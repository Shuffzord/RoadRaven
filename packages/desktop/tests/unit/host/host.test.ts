// The browser-mode host end to end, from source: startHost with a throwaway
// user-data directory, an MCP producer on the Event API socket and a browser
// tab on /rpc, both played by a plain WebSocket client.
//
// The host bundle swaps Electrobun's modules for the host's own at build time
// (vite.host.config.ts); the mocks below are the same swap for vitest. The
// built file itself is exercised in plugins/claude-code/tests/browserMode.e2e.test.ts.
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { request as httpRequest } from "node:http";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electrobun/view", () => import("../../../src/host/electroview"));
vi.mock(
	"../../../src/bun/platform/dialogs",
	() => import("../../../src/host/platform/dialogs"),
);
vi.mock(
	"../../../src/bun/platform/window",
	() => import("../../../src/host/platform/window"),
);
vi.mock(
	"../../../src/bun/platform/shell",
	() => import("../../../src/host/platform/shell"),
);

import { resetRefMap } from "../../../src/bun/refMap";
import { __resetSaveFileModuleForTests as resetSaveFile } from "../../../src/bun/saveFile";
import { getSentinelPath } from "../../../src/bun/sentinel";
import { getUserDataDir } from "../../../src/bun/settings";
import { onExternalFileChange } from "../../../src/host/documentHost";
import { type HostHandle, startHost } from "../../../src/host/index";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";
import {
	canSymlink,
	connect,
	handshakeStatus,
	makeSandbox,
	type Peer,
	type Sandbox,
	settle,
} from "./hostHarness";

const VERSION = "0.9.3";

let sandbox: Sandbox;
let host: HostHandle;
let hostLog: string[];
const peers: Peer[] = [];

async function start(
	extra: { workspaceDir?: string | null; bootFile?: string } = {},
) {
	host = await startHost({
		webDir: sandbox.webDir,
		workspaceDir:
			extra.workspaceDir === undefined ? sandbox.workspace : extra.workspaceDir,
		bootFile: extra.bootFile,
		version: VERSION,
		port: 0,
		userSpecifiedPort: true,
		log: (line) => hostLog.push(line),
	});
}

/** An MCP server's connection to the Event API. */
async function producer(): Promise<Peer> {
	// As a real MCP server does: the address the sentinel gives.
	const peer = await connect(onDisk(getSentinelPath()).url);
	peer.send({ type: "hello", source: "claude-code", version: VERSION });
	peers.push(peer);
	return peer;
}

/** A browser tab: /rpc with the token, then browser.hello. */
async function tab(): Promise<{
	peer: Peer;
	hello: NonNullable<unknown> & Record<string, any>;
}> {
	const token = new URL(host.browserUrl).searchParams.get("t");
	const peer = await connect(`ws://127.0.0.1:${host.port}/rpc?t=${token}`, {
		origin: `http://127.0.0.1:${host.port}`,
	});
	peers.push(peer);
	return { peer, hello: await peer.call("browser.hello") };
}

/** GET with full control of the headers (fetch refuses to set Host). */
function get(
	path: string,
	headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
	return new Promise((resolve, reject) => {
		const req = httpRequest(
			{ host: "127.0.0.1", port: host.port, path, headers },
			(res) => {
				let body = "";
				res.setEncoding("utf-8");
				res.on("data", (chunk) => {
					body += chunk;
				});
				res.on("end", () =>
					resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
				);
			},
		);
		req.on("error", reject);
		req.end();
	});
}

function onDisk(path: string) {
	return JSON.parse(readFileSync(path, "utf-8"));
}

/** A saved roadmap with one child, opened by the host; returns its ids. */
async function savedRoadmap(agent: Peer, name = "roadmap.json") {
	const created = await agent.call("createRoadmap", { title: "Plan" });
	const rootId: string = created.schema.nodes[0].id;
	const { nodeId } = await agent.call("createNode", {
		parentId: rootId,
		title: "First",
	});
	const path = join(sandbox.workspace, name);
	await agent.call("saveFileAs", { path });
	return { path, rootId, nodeId: nodeId as string };
}

beforeEach(() => {
	hostLog = [];
	sandbox = makeSandbox();
});

afterEach(async () => {
	await Promise.all(peers.splice(0).map((peer) => peer.close()));
	await host?.stop();
	resetStore();
	useEventLogStore.setState({ rows: [] });
	resetSaveFile();
	resetRefMap();
	vi.unstubAllEnvs();
	await sandbox.remove();
});

describe("startHost", () => {
	it("writes the sentinel with mode and browserUrl, and removes it on stop", async () => {
		await start();
		expect(host.url).toBe(`http://127.0.0.1:${host.port}/`);
		expect(host.browserUrl).toMatch(
			new RegExp(`^http://127\\.0\\.0\\.1:${host.port}/\\?t=[0-9a-f]{64}$`),
		);
		const sentinel = onDisk(getSentinelPath());
		expect(sentinel).toMatchObject({
			port: host.port,
			// The Event API needs the token too, so the address carries it.
			url: `ws://127.0.0.1:${host.port}/?t=${host.browserUrl.split("?t=")[1]}`,
			pid: process.pid,
			mode: "browser",
			browserUrl: host.browserUrl,
		});
		if (process.platform !== "win32") {
			// It carries the token.
			expect(statSync(getSentinelPath()).mode & 0o777).toBe(0o600);
		}

		await host.stop();
		expect(existsSync(getSentinelPath())).toBe(false);
	});

	it("keeps the token across restarts", async () => {
		await start();
		const first = host.browserUrl.split("?t=")[1];
		await host.stop();
		await start();
		expect(host.browserUrl.split("?t=")[1]).toBe(first);
		expect(readFileSync(join(getUserDataDir(), "browser-token"), "utf-8")).toBe(
			first,
		);
	});

	it("refuses a second host in the same process", async () => {
		await start();
		await expect(
			startHost({
				webDir: sandbox.webDir,
				workspaceDir: null,
				version: VERSION,
				port: 0,
				userSpecifiedPort: true,
			}),
		).rejects.toThrow(/already running/);
	});

	it("fails cleanly when the port is taken, leaving nothing behind", async () => {
		await start();
		const taken = host.port;
		// Same process, so the "one host" guard would answer first: stop the
		// host but keep its port busy with a plain listener.
		await host.stop();
		const { createServer } = await import("node:http");
		const blocker = createServer();
		await new Promise<void>((resolve) =>
			blocker.listen(taken, "127.0.0.1", resolve),
		);
		try {
			await expect(
				startHost({
					webDir: sandbox.webDir,
					workspaceDir: null,
					version: VERSION,
					port: taken,
					userSpecifiedPort: true,
					log: (line) => hostLog.push(line),
				}),
			).rejects.toMatchObject({ code: "EADDRINUSE", attempted: [taken] });
			expect(existsSync(getSentinelPath())).toBe(false);
		} finally {
			await new Promise((resolve) => blocker.close(resolve));
		}
		// And the failed start did not leave the "running" flag set.
		await start();
	});

	it("opens ROADRAVEN_FILE at start", async () => {
		await start();
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		await agent.close();
		await host.stop();
		resetStore();
		resetSaveFile();

		vi.stubEnv("ROADRAVEN_FILE", path);
		await start({ workspaceDir: null });
		const state = useRoadmapStore.getState();
		expect(state.filePath).toBe(path);
		expect(state.schema?.title).toBe("Plan");
	});

	it("opens a boot file only when it lies inside the workspace", async () => {
		await start();
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		await agent.close();
		await host.stop();
		resetStore();
		resetSaveFile();

		await start({
			workspaceDir: join(sandbox.base, "elsewhere"),
			bootFile: path,
		});
		expect(useRoadmapStore.getState().schema).toBeNull();
	});

	it("reopens the most recent roadmap only when it lies inside the workspace", async () => {
		await start();
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		await agent.close();
		await host.stop();
		resetStore();
		resetSaveFile();

		// Another project's host: the recent file is not its business.
		await start({ workspaceDir: join(sandbox.base, "elsewhere") });
		expect(useRoadmapStore.getState().schema).toBeNull();
		await host.stop();

		await start();
		expect(useRoadmapStore.getState().filePath).toBe(path);
	});
});

describe("status events and a view of plan files", () => {
	const view = JSON.stringify({
		version: "1.0",
		title: "plans",
		nodes: [
			{
				id: "root",
				title: "plans",
				status: "not-started",
				metadata: { planView: true },
				children: [{ id: "n1", title: "one", status: "not-started" }],
			},
		],
	});
	let path: string;

	beforeEach(() => {
		mkdirSync(join(sandbox.workspace, ".roadraven"));
		path = join(sandbox.workspace, ".roadraven", "plans.roadmap.json");
		writeFileSync(path, view);
	});

	const status = () => useRoadmapStore.getState().nodeIndex.get("n1")?.status;
	const sendStatus = async () => {
		const agent = await producer();
		agent.send({ nodeId: "n1", status: "completed" });
		await settle();
		await agent.close();
	};

	it("keeps no backup of the view outside the project", async () => {
		await start({ bootFile: path });
		const backups = join(getUserDataDir(), "backups");
		const names = existsSync(backups) ? readdirSync(backups) : [];
		expect(names.filter((n) => n.startsWith("plans."))).toEqual([]);
	});

	it("ignores a status frame and writes no events file", async () => {
		await start({ bootFile: path });
		await sendStatus();
		expect(status()).toBe("not-started");
		expect(existsSync(`${path}.events.jsonl`)).toBe(false);
	});

	it("does not replay an events file left beside the view", async () => {
		const line = {
			t: new Date().toISOString(),
			nodeId: "n1",
			status: "completed",
		};
		writeFileSync(`${path}.events.jsonl`, `${JSON.stringify(line)}\n`);
		await start({ bootFile: path });
		await settle();
		expect(status()).toBe("not-started");
	});

	it.skipIf(!canSymlink)(
		"appends nothing through an events file that is a link",
		async () => {
			const outside = join(sandbox.base, "outside.txt");
			writeFileSync(outside, "mine\n");
			symlinkSync(outside, `${path}.events.jsonl`);
			await start({ bootFile: path });
			await sendStatus();
			expect(readFileSync(outside, "utf-8")).toBe("mine\n");
		},
	);
});

describe("HTTP", () => {
	beforeEach(() => start());

	it("keeps GET / as the Event API marker for non-browser clients", async () => {
		const res = await get("/", { host: `127.0.0.1:${host.port}` });
		expect(res.status).toBe(200);
		expect(JSON.parse(res.body)).toEqual({
			service: "roadraven-event-api",
			ok: true,
		});
	});

	it("answers a request it cannot parse with 400, not 500", async () => {
		const status = await new Promise<number>((resolve, reject) => {
			const req = httpRequest(
				{
					host: "127.0.0.1",
					port: host.port,
					path: "/",
					method: "TRACE",
					headers: { host: `127.0.0.1:${host.port}` },
				},
				(res) => {
					res.resume();
					resolve(res.statusCode ?? 0);
				},
			);
			req.on("error", reject);
			req.end();
		});
		expect(status).toBe(400);
	});

	it("serves the app to a browser, unframeable and without CORS", async () => {
		const res = await get("/", {
			host: `localhost:${host.port}`,
			accept: "text/html,application/xhtml+xml",
		});
		expect(res.status).toBe(200);
		expect(res.body).toContain("<title>app</title>");
		expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
		expect(res.headers["x-content-type-options"]).toBe("nosniff");
		expect(res.headers["x-frame-options"]).toBe("DENY");
		expect(res.headers["referrer-policy"]).toBe("no-referrer");
		expect(res.headers["access-control-allow-origin"]).toBeUndefined();
	});

	it("serves static assets without a token", async () => {
		const res = await get("/assets/app-1a2b.js");
		expect(res.status).toBe(200);
		expect(res.headers["content-type"]).toBe("text/javascript; charset=utf-8");
		expect(res.headers["x-content-type-options"]).toBe("nosniff");
		expect(res.headers["cache-control"]).toContain("immutable");
	});

	it("answers 404 for a missing file and for path traversal", async () => {
		writeFileSync(join(sandbox.base, "secret.txt"), "secret");
		expect((await get("/nope.js")).status).toBe(404);
		expect((await get("/assets")).status).toBe(404);
		for (const path of [
			"/../secret.txt",
			"/%2e%2e/secret.txt",
			"/..%2fsecret.txt",
		]) {
			const res = await get(path);
			expect(res.status).toBe(404);
			expect(res.body).not.toContain("secret");
		}
	});

	it("rejects a request whose Host is not this server (DNS rebinding)", async () => {
		for (const path of ["/", "/assets/app-1a2b.js"]) {
			const res = await get(path, {
				host: `evil.example:${host.port}`,
				accept: "text/html",
			});
			expect(res.status).toBe(403);
			expect(res.body).not.toContain("<title>");
		}
	});

	it("accepts a Host the operator listed in ROADRAVEN_ALLOWED_HOSTS", async () => {
		await host.stop();
		vi.stubEnv("ROADRAVEN_ALLOWED_HOSTS", "box-47921.app.github.dev");
		await start();
		const res = await get("/", {
			host: "box-47921.app.github.dev",
			accept: "text/html",
		});
		expect(res.status).toBe(200);
	});
});

describe("WebSocket admission", () => {
	beforeEach(() => start());
	const ws = (path: string) => `ws://127.0.0.1:${host.port}${path}`;
	const token = () => new URL(host.browserUrl).searchParams.get("t");

	it("rejects /rpc without the token or with a wrong one", async () => {
		expect(await handshakeStatus(ws("/rpc"))).toBe(403);
		expect(await handshakeStatus(ws(`/rpc?t=${"0".repeat(64)}`))).toBe(403);
		expect(host.tabCount()).toBe(0);
	});

	it("rejects a cross-origin handshake, even with the token", async () => {
		const options = { origin: "https://evil.example" };
		expect(await handshakeStatus(ws(`/rpc?t=${token()}`), options)).toBe(403);
		expect(await handshakeStatus(ws(`/?t=${token()}`), options)).toBe(403);
		expect(
			await handshakeStatus(ws(`/?t=${token()}`), { origin: "null" }),
		).toBe(403);
	});

	it("rejects the Event API socket without the token: another local process cannot drive the tools", async () => {
		expect(await handshakeStatus(ws("/"))).toBe(403);
		expect(await handshakeStatus(ws(`/?t=${"0".repeat(64)}`))).toBe(403);
		expect(await handshakeStatus(ws("/anything"))).toBe(403);
		const agent = await producer();
		expect((await agent.call("getOpenFile")).filePath).toBeNull();
	});

	it("rejects a handshake whose Host is not this server", async () => {
		const options = { headers: { host: `evil.example:${host.port}` } };
		expect(await handshakeStatus(ws(`/rpc?t=${token()}`), options)).toBe(403);
		expect(await handshakeStatus(ws("/"), options)).toBe(403);
	});

	it("admits a tab with the token and counts it", async () => {
		const { peer, hello } = await tab();
		expect(host.tabCount()).toBe(1);
		expect(hello).toMatchObject({
			appVersion: VERSION,
			platform: process.platform,
			workspaceDir: sandbox.workspace,
			events: [],
			snapshot: { docKey: "none", schema: null, filePath: null },
		});
		await peer.close();
		await expect.poll(() => host.tabCount()).toBe(0);
	});
});

describe("agent tools", () => {
	beforeEach(() => start());

	it("creates, edits, saves inside the workspace and autosaves later edits", async () => {
		const agent = await producer();
		const { path, rootId, nodeId } = await savedRoadmap(agent);
		expect(onDisk(path).nodes[0].children[0].title).toBe("First");

		const before = await agent.call("getRoadmap");
		expect(before).toMatchObject({ filePath: path, isUntitled: false });
		await agent.call("updateNodeStatus", { nodeId, status: "building" });
		await agent.call("createNode", { parentId: rootId, title: "Second" });
		// No explicit save: the host's own autosave (2 s structural debounce).
		await expect
			.poll(() => onDisk(path).nodes[0].children.length, { timeout: 5000 })
			.toBe(2);
		expect(onDisk(path).nodes[0].children[0].status).toBe("building");
	});

	it("refuses saveFile on an untitled roadmap instead of claiming it saved", async () => {
		const agent = await producer();
		const created = await agent.call("createRoadmap", { title: "Plan" });
		await agent.call("createNode", {
			parentId: created.schema.nodes[0].id,
			title: "First",
		});

		const refused = await agent.request("saveFile", {});
		expect(refused.error).toMatchObject({ code: "save_error" });
		expect(refused.error?.hint).toContain("saveFileAs");

		// A file-backed roadmap still saves.
		const path = join(sandbox.workspace, "plan.json");
		await agent.call("saveFileAs", { path });
		expect(await agent.call("saveFile")).toEqual({ ok: true });
	});

	it("writes an unsaved untitled roadmap to a recovery file when the host stops", async () => {
		const agent = await producer();
		const created = await agent.call("createRoadmap", { title: "Plan" });
		await agent.call("createNode", {
			parentId: created.schema.nodes[0].id,
			title: "Do not lose me",
		});

		await host.stop();

		const recovered = readdirSync(sandbox.workspace).filter((name) =>
			name.startsWith("roadmap-recovered-"),
		);
		expect(recovered).toHaveLength(1);
		const path = join(sandbox.workspace, recovered[0]);
		expect(onDisk(path).nodes[0].children[0].title).toBe("Do not lose me");
		// The file's name, not its path: the log quotes the path, which
		// doubles every backslash of a Windows one.
		expect(hostLog.join("\n")).toContain(recovered[0]);
	});

	it("stops without rewriting a file it has nothing to save to: an edit made on disk a moment before survives", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		// Another program saves the file, and the host stops inside the
		// watcher's 500 ms debounce, before it has seen the change.
		writeFileSync(
			path,
			JSON.stringify({ ...onDisk(path), title: "External edit" }, null, 2),
		);

		await host.stop();

		expect(onDisk(path).title).toBe("External edit");
	});

	it("sees another program's change to a file that Save As created", async () => {
		const agent = await producer();
		// Nothing has loaded this file: Save As has to start the watch.
		const { path } = await savedRoadmap(agent);

		writeFileSync(
			path,
			JSON.stringify({ ...onDisk(path), title: "Edited elsewhere" }),
		);

		await vi.waitFor(
			async () =>
				expect((await agent.call("getOpenFile")).title).toBe(
					"Edited elsewhere",
				),
			{ timeout: 3000 },
		);
	});

	it("does not write a file nobody edited: another program's change right after it was opened survives", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		await agent.call("createRoadmap", { title: "Elsewhere" });
		await agent.call("openFile", { path });
		const opened = statSync(path).ino;
		// Inside the two seconds after which autosave used to write the file
		// it had just read, from its own unchanged copy.
		await settle(300);
		writeFileSync(
			path,
			JSON.stringify({ ...onDisk(path), title: "Edited elsewhere" }),
		);

		await vi.waitFor(
			async () =>
				expect((await agent.call("getOpenFile")).title).toBe(
					"Edited elsewhere",
				),
			{ timeout: 3000 },
		);
		await settle(2200);
		expect(onDisk(path).title).toBe("Edited elsewhere");
		expect(statSync(path).ino).toBe(opened);
	}, 15_000);

	it("sees another program's change made a moment after its own save", async () => {
		const agent = await producer();
		const { path, rootId } = await savedRoadmap(agent);
		await agent.call("createNode", { parentId: rootId, title: "Second" });
		await agent.call("saveFile");
		await vi.waitFor(() =>
			expect(onDisk(path).nodes[0].children).toHaveLength(2),
		);
		// Well inside the time in which every change used to be taken for
		// the host's own write.
		await settle(200);
		writeFileSync(
			path,
			JSON.stringify({ ...onDisk(path), title: "Edited elsewhere" }),
		);

		await vi.waitFor(
			async () =>
				expect((await agent.call("getOpenFile")).title).toBe(
					"Edited elsewhere",
				),
			{ timeout: 3000 },
		);
	}, 15_000);

	it("writes a file again when it is gone, though nothing was edited", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		rmSync(path);

		await agent.call("saveFile");

		await vi.waitFor(() => expect(existsSync(path)).toBe(true));
		expect(onDisk(path).title).toBe("Plan");
	});

	it("does not answer an agent's saveFile with ok when the file cannot be written", async () => {
		const agent = await producer();
		const { path, rootId } = await savedRoadmap(agent);
		// Nothing can be written over a directory.
		rmSync(path);
		mkdirSync(path);
		await agent.call("createNode", { parentId: rootId, title: "Second" });

		const refused = await agent.request("saveFile", {});

		expect(refused.error).toMatchObject({ code: "save_error" });
		expect(refused.error?.hint).toContain("saveFileAs");
	});

	it("answers an agent's saveFile once the file holds the edit", async () => {
		const agent = await producer();
		const { path, rootId } = await savedRoadmap(agent);
		await agent.call("createNode", { parentId: rootId, title: "Second" });

		expect(await agent.call("saveFile")).toEqual({ ok: true });

		expect(onDisk(path).nodes[0].children).toHaveLength(2);
	});

	it("answers a tab's Save for a file another program removed by writing it again", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		const { peer, hello } = await tab();
		rmSync(path);

		const saved = await peer.call("saveFile", {
			schema: hello.snapshot.schema,
			filePath: path,
		});

		expect(saved).toEqual({ ok: true });
		expect(onDisk(path).title).toBe("Plan");
	});

	it("stops with the open file removed by another program: the roadmap is written to it again", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		rmSync(path);

		await host.stop();

		expect(onDisk(path).title).toBe("Plan");
		expect(recoveredFiles()).toEqual([]);
	});

	it("stops with the open file and its folder removed: the roadmap goes to a recovery file", async () => {
		const agent = await producer();
		const dir = join(sandbox.workspace, "plans");
		mkdirSync(dir);
		const created = await agent.call("createRoadmap", { title: "Plan" });
		await agent.call("createNode", {
			parentId: created.schema.nodes[0].id,
			title: "First",
		});
		await agent.call("saveFileAs", { path: join(dir, "plan.json") });
		rmSync(dir, { recursive: true });

		await host.stop();

		const [recovered] = recoveredFiles();
		expect(onDisk(join(sandbox.workspace, recovered)).title).toBe("Plan");
	});

	it("stops with an agent's edit still waiting for autosave: the edit is on disk", async () => {
		const agent = await producer();
		const { path, nodeId } = await savedRoadmap(agent);
		await agent.call("updateNodeStatus", { nodeId, status: "building" });

		await host.stop();

		expect(onDisk(path).nodes[0].children[0].status).toBe("building");
	});

	it("stops while a save it was asked for is still being written: the file is whole and current", async () => {
		const agent = await producer();
		const { path, rootId } = await savedRoadmap(agent);
		await agent.call("createNode", { parentId: rootId, title: "Second" });
		// saveFile answers at once and writes in the background.
		await agent.call("saveFile");

		await host.stop();

		expect(
			onDisk(path).nodes[0].children.map((n: { title: string }) => n.title),
		).toEqual(["First", "Second"]);
	});

	/** A tab's Save As with its path dialog left open: the queue is held. */
	async function saveAsDialogOpen(): Promise<void> {
		const { peer, hello } = await tab();
		peer.send({
			type: "request",
			id: "save-as",
			method: "saveFileAs",
			params: {
				schema: hello.snapshot.schema,
				...(hello.snapshot.filePath
					? {
							defaultPath: dirname(hello.snapshot.filePath),
							defaultName: basename(hello.snapshot.filePath),
						}
					: { defaultName: "roadmap.json" }),
			},
		});
		await peer.next((f) => f.method === "browser.pickPath");
	}

	const recoveredFiles = (): string[] =>
		readdirSync(sandbox.workspace).filter((name) =>
			name.startsWith("roadmap-recovered-"),
		);

	it("stops while a tab's Save As dialog is open: an edit of the file made meanwhile is on disk", async () => {
		const agent = await producer();
		const { path, rootId } = await savedRoadmap(agent);
		await saveAsDialogOpen();
		await agent.call("createNode", { parentId: rootId, title: "Second" });

		await host.stop();

		expect(
			onDisk(path).nodes[0].children.map((n: { title: string }) => n.title),
		).toEqual(["First", "Second"]);
		expect(recoveredFiles()).toEqual([]);
	});

	it("stops while a tab's Save As dialog is open on an untitled roadmap: the recovery file has the latest edit", async () => {
		const agent = await producer();
		const created = await agent.call("createRoadmap", { title: "Plan" });
		const parentId = created.schema.nodes[0].id;
		await agent.call("createNode", { parentId, title: "Before the dialog" });
		await saveAsDialogOpen();
		await agent.call("createNode", { parentId, title: "During the dialog" });

		await host.stop();

		const [recovered] = recoveredFiles();
		expect(
			onDisk(join(sandbox.workspace, recovered)).nodes[0].children.map(
				(n: { title: string }) => n.title,
			),
		).toEqual(["Before the dialog", "During the dialog"]);
	});

	it("stops with an edit its file cannot take: the roadmap goes to a recovery file", async () => {
		const agent = await producer();
		const { path, rootId } = await savedRoadmap(agent);
		// Nothing can be written over a directory.
		rmSync(path);
		mkdirSync(path);
		await agent.call("createNode", { parentId: rootId, title: "Second" });

		await host.stop();

		const [recovered] = recoveredFiles();
		expect(
			onDisk(join(sandbox.workspace, recovered)).nodes[0].children.map(
				(n: { title: string }) => n.title,
			),
		).toEqual(["First", "Second"]);
		expect(hostLog.join("\n")).toContain(recovered);
	});

	it("leaves no recovery file for a saved roadmap or an untouched new one", async () => {
		const agent = await producer();
		await savedRoadmap(agent);
		await agent.call("createRoadmap", { title: "Empty" });

		await host.stop();

		expect(
			readdirSync(sandbox.workspace).filter((n) => n.includes("recovered")),
		).toEqual([]);
	});

	it("enforces expectedRevision (stale_write)", async () => {
		const agent = await producer();
		const { nodeId } = await savedRoadmap(agent);
		const { revision } = await agent.call("getRoadmap");

		const stale = await agent.request("updateNodeStatus", {
			nodeId,
			status: "building",
			expectedRevision: revision - 1,
		});
		expect(stale.error).toMatchObject({
			code: "stale_write",
			data: { currentRevision: revision },
		});
		await agent.call("updateNodeStatus", {
			nodeId,
			status: "building",
			expectedRevision: revision,
		});
		expect((await agent.call("getRoadmap")).revision).toBe(revision + 1);
	});

	it("keeps the path gate: nothing outside the workspace is opened or saved", async () => {
		const agent = await producer();
		await agent.call("createRoadmap", { title: "Plan" });
		const outside = join(sandbox.base, "outside.json");
		writeFileSync(outside, "{}");

		for (const method of ["saveFileAs", "openFile"]) {
			const refused = await agent.request(method, { path: outside });
			expect(refused.error?.code).toBe("path_not_permitted");
		}
		expect(readFileSync(outside, "utf-8")).toBe("{}");
	});

	it.skipIf(!canSymlink)(
		"does not follow a link out of the workspace",
		async () => {
			const agent = await producer();
			const { path } = await savedRoadmap(agent);
			const elsewhere = join(sandbox.base, "elsewhere");
			mkdirSync(elsewhere);
			cpSync(path, join(elsewhere, "theirs.json"));
			symlinkSync(elsewhere, join(sandbox.workspace, "linkdir"), "dir");
			symlinkSync(
				join(elsewhere, "theirs.json"),
				join(sandbox.workspace, "link.json"),
			);
			// A dangling link: a write would create its target.
			symlinkSync(
				join(elsewhere, "new.json"),
				join(sandbox.workspace, "dangling.json"),
			);

			for (const [method, name] of [
				["saveFileAs", "linkdir/x.json"],
				["saveFileAs", "dangling.json"],
				["openFile", "linkdir/theirs.json"],
				["openFile", "link.json"],
			]) {
				const refused = await agent.request(method, {
					path: join(sandbox.workspace, name),
				});
				expect(refused.error?.code, `${method} ${name}`).toBe(
					"path_not_permitted",
				);
			}
			expect(existsSync(join(elsewhere, "x.json"))).toBe(false);
			expect(existsSync(join(elsewhere, "new.json"))).toBe(false);
			expect((await agent.call("getOpenFile")).filePath).toBe(path);
		},
	);

	it("opens a relative path from the workspace, $ref parts included", async () => {
		const samples = join(__dirname, "..", "..", "..", "..", "..", "samples");
		cpSync(
			join(samples, "cfa-l1-roadmap.json"),
			join(sandbox.workspace, "cfa.json"),
		);
		cpSync(join(samples, "cfa-l1"), join(sandbox.workspace, "cfa-l1"), {
			recursive: true,
		});
		const agent = await producer();

		const byName = await agent.call("openFile", { path: "cfa.json" });
		expect(byName.filePath).toBe(join(sandbox.workspace, "cfa.json"));
		const relativeCount = (await agent.call("getOpenFile")).nodeCount;

		await agent.call("openFile", { path: join(sandbox.workspace, "cfa.json") });
		expect(relativeCount).toBe((await agent.call("getOpenFile")).nodeCount);
		// The split file's parts are in the tree, not left as placeholders.
		expect(relativeCount).toBeGreaterThan(50);
	});

	it("refuses a save path that is not .json or would replace a non-roadmap", async () => {
		const agent = await producer();
		await agent.call("createRoadmap", { title: "Plan" });
		const pkg = join(sandbox.workspace, "package.json");
		writeFileSync(pkg, '{"name":"mine"}');

		const notJson = await agent.request("saveFileAs", {
			path: join(sandbox.workspace, "roadmap.txt"),
		});
		expect(notJson.error).toMatchObject({
			code: "save_error",
			message: "Cannot save there: the file name must end in .json.",
		});
		const overwrite = await agent.request("saveFileAs", { path: pkg });
		expect(overwrite.error?.code).toBe("save_error");
		expect(overwrite.error?.message).toContain("not a roadmap");
		expect(readFileSync(pkg, "utf-8")).toBe('{"name":"mine"}');
		expect(useRoadmapStore.getState().isUntitled).toBe(true);
	});

	it("replaces an existing roadmap file on saveFileAs", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent, "old.json");
		await agent.call("createRoadmap", { title: "Newer" });
		await agent.call("saveFileAs", { path });
		expect(onDisk(path).title).toBe("Newer");
	});

	it("answers openFile at once when the open roadmap is untitled with edits", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		const created = await agent.call("createRoadmap", { title: "Scratch" });
		await agent.call("createNode", {
			parentId: created.schema.nodes[0].id,
			title: "Unsaved",
		});

		const startedAt = Date.now();
		const refused = await agent.request("openFile", { path });
		expect(refused.error?.code).toBe("autosave_timeout");
		expect(refused.error?.hint).toContain("saveFileAs");
		// Not the dispatcher's 5 s wait for a Save As dialog nobody can answer.
		expect(Date.now() - startedAt).toBeLessThan(1000);
		expect(useRoadmapStore.getState().schema?.title).toBe("Scratch");
	});

	it("applies a live event to the document and stops at the kill-switch", async () => {
		const agent = await producer();
		const { nodeId } = await savedRoadmap(agent);
		agent.send({ nodeId, status: "completed" });
		await expect
			.poll(() => useRoadmapStore.getState().nodeIndex.get(nodeId)?.status)
			.toBe("completed");

		writeFileSync(
			join(getUserDataDir(), "settings.json"),
			JSON.stringify({ agentApi: { enabled: false } }),
		);
		const blocked = await agent.request("getRoadmap");
		expect(blocked.error?.code).toBe("agent_api_disabled");
	});

	it("writes pending edits on stop", async () => {
		const agent = await producer();
		const { path, nodeId } = await savedRoadmap(agent);
		await agent.call("updateNodeNotes", { nodeId, notes: "last words" });
		expect(onDisk(path).nodes[0].children[0].notes).toBeUndefined();

		await host.stop();
		expect(onDisk(path).nodes[0].children[0].notes).toBe("last words");
	});

	it("never writes to stdout", async () => {
		const write = vi.spyOn(process.stdout, "write");
		const agent = await producer();
		await savedRoadmap(agent);
		await agent.request("getNode", { nodeId: "missing" });
		await agent.request("saveFileAs", { path: "/nowhere/x.json" });
		await host.stop();
		expect(write).not.toHaveBeenCalled();
		write.mockRestore();
	});
});

describe("tabs", () => {
	beforeEach(() => start());

	it("mirrors an agent write to every tab as one snapshot", async () => {
		const agent = await producer();
		const { rootId } = await savedRoadmap(agent);
		const a = await tab();
		const b = await tab();
		expect(a.hello.snapshot.schema.title).toBe("Plan");
		const mark = a.peer.frames.length;

		await agent.call("createNode", { parentId: rootId, title: "Second" });
		const { revision } = await agent.call("getRoadmap");

		for (const { peer } of [a, b]) {
			const snapshot = await peer.next(
				(f) =>
					f.name === "browser.snapshot" &&
					(f.payload as { revision: number }).revision === revision,
			);
			expect(snapshot.payload).toMatchObject({
				docKey: a.hello.snapshot.docKey,
				isUntitled: false,
			});
			expect(
				(snapshot.payload as { schema: { nodes: [{ children: unknown[] }] } })
					.schema.nodes[0].children,
			).toHaveLength(2);
		}
		// createNode makes several store updates; a tab sees them as one frame.
		await settle();
		expect(a.peer.messages("browser.snapshot", mark)).toHaveLength(1);
	});

	it("pushes each event-log entry once, agent audit and live event alike", async () => {
		const agent = await producer();
		const { nodeId } = await savedRoadmap(agent);
		const { peer, hello } = await tab();
		// What happened before the tab connected arrives with hello.
		expect(hello.events.length).toBeGreaterThan(0);
		const mark = peer.frames.length;

		await agent.call("updateNodeStatus", { nodeId, status: "building" });
		agent.send({ nodeId, status: "completed" });
		await expect
			.poll(() => useRoadmapStore.getState().nodeIndex.get(nodeId)?.status)
			.toBe("completed");
		await settle();

		const pushed = peer
			.messages("pushEventLog", mark)
			.flatMap(
				(f) => (f.payload as { events: Array<{ status: string }> }).events,
			);
		expect(pushed.map((e) => e.status)).toEqual(["building", "completed"]);
	});

	it("takes a tab's edit on the current revision and tells the other tabs", async () => {
		const agent = await producer();
		await savedRoadmap(agent);
		const a = await tab();
		const b = await tab();
		const base = a.hello.snapshot;
		const edited = structuredClone(base.schema);
		edited.nodes[0].children[0].title = "Renamed in a tab";
		const markA = a.peer.frames.length;

		const result = await a.peer.call("browser.docSync", {
			docKey: base.docKey,
			baseRevision: base.revision,
			schema: edited,
		});
		expect(result).toEqual({ ok: true, revision: base.revision + 1 });

		// The agent reads the tab's edit; the other tab is sent it.
		const seen = await agent.call("getRoadmap");
		expect(seen.schema.nodes[0].children[0].title).toBe("Renamed in a tab");
		expect(seen.revision).toBe(base.revision + 1);
		const snapshot = await b.peer.next(
			(f) =>
				f.name === "browser.snapshot" &&
				(f.payload as { revision: number }).revision === base.revision + 1,
		);
		expect(
			(snapshot.payload as typeof base).schema.nodes[0].children[0].title,
		).toBe("Renamed in a tab");
		// The tab that made the edit has it already.
		await settle();
		expect(a.peer.messages("browser.snapshot", markA)).toHaveLength(0);
		// And the host saves it like any other edit.
		await expect
			.poll(() => onDisk(base.filePath).nodes[0].children[0].title, {
				timeout: 5000,
			})
			.toBe("Renamed in a tab");
	});

	it("answers stale when the host moved on, and sends the snapshot to rebase on", async () => {
		const agent = await producer();
		const { rootId } = await savedRoadmap(agent);
		const { peer, hello } = await tab();
		const base = hello.snapshot;
		await agent.call("createNode", { parentId: rootId, title: "By agent" });
		const { revision } = await agent.call("getRoadmap");
		const mark = peer.frames.length;

		const edited = structuredClone(base.schema);
		edited.nodes[0].title = "Tab's stale edit";
		const result = await peer.call("browser.docSync", {
			docKey: base.docKey,
			baseRevision: base.revision,
			schema: edited,
		});
		expect(result).toEqual({ ok: false, reason: "stale" });

		const snapshot = await peer.next(
			(f) => f.name === "browser.snapshot",
			mark,
		);
		expect((snapshot.payload as typeof base).revision).toBe(revision);
		// The agent's node survived; the stale edit was not applied.
		const now = await agent.call("getRoadmap");
		expect(now.schema.nodes[0].title).not.toBe("Tab's stale edit");
		expect(now.schema.nodes[0].children).toHaveLength(2);
	});

	it("treats identical content as a no-op, whatever revision it was built on", async () => {
		const agent = await producer();
		await savedRoadmap(agent);
		const { peer, hello } = await tab();
		const base = hello.snapshot;

		const same = await peer.call("browser.docSync", {
			docKey: base.docKey,
			baseRevision: base.revision - 3,
			// Only the revision counter differs.
			schema: { ...base.schema, revision: 999 },
		});
		expect(same).toEqual({ ok: true, revision: base.revision });
		expect((await agent.call("getRoadmap")).revision).toBe(base.revision);
	});

	it("answers doc_changed for an edit of a document that is no longer open", async () => {
		const agent = await producer();
		await savedRoadmap(agent);
		const { peer, hello } = await tab();
		const base = hello.snapshot;
		await agent.call("createRoadmap", { title: "Another" });

		const edited = structuredClone(base.schema);
		edited.title = "Edit of the old file";
		const result = await peer.call("browser.docSync", {
			docKey: base.docKey,
			baseRevision: base.revision,
			schema: edited,
		});
		expect(result).toEqual({ ok: false, reason: "doc_changed" });
		expect(useRoadmapStore.getState().schema?.title).toBe("Another");
	});

	it("rejects a schema that is not a roadmap", async () => {
		const agent = await producer();
		await savedRoadmap(agent);
		const { peer, hello } = await tab();
		const response = await peer.request("browser.docSync", {
			docKey: hello.snapshot.docKey,
			baseRevision: hello.snapshot.revision,
			schema: { version: "1.0", nodes: "nope" },
		});
		expect(response.error?.message).toContain("invalid schema");
		expect(useRoadmapStore.getState().schema?.title).toBe("Plan");
	});

	it("follows a tab that opened a document of its own (a sample), after saving the file", async () => {
		const agent = await producer();
		const { path, nodeId } = await savedRoadmap(agent);
		await agent.call("updateNodeNotes", { nodeId, notes: "unsaved yet" });
		const { peer } = await tab();
		const { revision } = await agent.call("getRoadmap");

		const sample = {
			version: "1.0",
			title: "Sample",
			nodes: [{ id: "sample-root", title: "Root", status: "not-started" }],
		};
		const result = await peer.call("browser.docSync", {
			docKey: "untitled:sample-root",
			baseRevision: revision,
			schema: sample,
		});
		expect(result.ok).toBe(true);
		const state = useRoadmapStore.getState();
		expect(state).toMatchObject({ isUntitled: true, filePath: null });
		expect(state.schema?.title).toBe("Sample");
		// The file-backed document was written before it was left.
		expect(onDisk(path).nodes[0].children[0].notes).toBe("unsaved yet");
	});

	it("opens a file for a tab on the host: stamped response, no snapshot in between", async () => {
		const agent = await producer();
		const first = await savedRoadmap(agent, "first.json");
		await agent.call("createRoadmap", { title: "Second plan" });
		const second = join(sandbox.workspace, "second.json");
		await agent.call("saveFileAs", { path: second });
		const a = await tab();
		const b = await tab();
		const markA = a.peer.frames.length;

		const response = await a.peer.call("loadFile", { path: first.path });
		expect(response).toMatchObject({
			filePath: first.path,
			errors: [],
			sidecarUpdates: [],
			linkedFiles: [],
			_sync: { docKey: first.path },
		});
		expect(response.data.title).toBe("Plan");
		// The host is on that file now, at the stamped revision.
		const now = await agent.call("getRoadmap");
		expect(now).toMatchObject({
			filePath: first.path,
			revision: response._sync.revision,
		});
		// The requesting tab got the document in the response only...
		await settle();
		expect(a.peer.messages("browser.snapshot", markA)).toHaveLength(0);
		// ...and the other tab as a snapshot.
		const snapshot = await b.peer.next(
			(f) =>
				f.name === "browser.snapshot" &&
				(f.payload as { docKey: string }).docKey === first.path,
		);
		expect((snapshot.payload as { revision: number }).revision).toBe(
			response._sync.revision,
		);
	});

	it("reports a file a tab asked for that cannot be read, and keeps the document", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		const { peer } = await tab();
		const response = await peer.call("loadFile", {
			path: join(sandbox.workspace, "missing.json"),
		});
		expect(response.data).toBeNull();
		expect(response.errors[0].code).toBe("file_read_error");
		expect(response._sync).toBeUndefined();
		expect(useRoadmapStore.getState().filePath).toBe(path);
	});

	it("runs newFile and closeFile on the host", async () => {
		const agent = await producer();
		const { path, nodeId } = await savedRoadmap(agent);
		await agent.call("updateNodeNotes", { nodeId, notes: "kept" });
		const { peer } = await tab();

		const created = await peer.call("newFile");
		expect(created.filePath).toBeNull();
		expect(created._sync.docKey).toBe(`untitled:${created.data.nodes[0].id}`);
		expect(await agent.call("getRoadmap")).toMatchObject({
			isUntitled: true,
			revision: created._sync.revision,
		});
		// Leaving the file-backed document wrote its pending edit.
		expect(onDisk(path).nodes[0].children[0].notes).toBe("kept");

		const closed = await peer.call("closeFile");
		expect(closed).toEqual({
			ok: true,
			_sync: { docKey: "none", revision: created._sync.revision },
		});
		expect((await agent.request("getRoadmap")).error?.code).toBe(
			"no_file_loaded",
		);
	});

	it("routes a tab's Save As dialog to that tab (browser.pickPath)", async () => {
		const agent = await producer();
		const created = await agent.call("createRoadmap", {
			title: "Untitled plan",
		});
		const a = await tab();
		const b = await tab();
		const target = join(sandbox.workspace, "picked.json");

		const saving = a.peer.call("saveFileAs", {
			schema: created.schema,
			defaultName: "roadmap.json",
		});
		const pick = await a.peer.next((f) => f.method === "browser.pickPath");
		expect(pick.params).toMatchObject({
			mode: "save",
			title: "Save Roadmap",
			defaultName: "roadmap.json",
			extensions: ["json"],
		});
		// Untitled: no directory, so the tab's dialog starts in the workspace.
		expect(
			(pick.params as { defaultPath?: string }).defaultPath,
		).toBeUndefined();
		a.peer.send({ type: "response", id: pick.id, result: { path: target } });

		const response = await saving;
		expect(response).toMatchObject({
			filePath: target,
			_sync: { docKey: target },
		});
		expect(onDisk(target).title).toBe("Untitled plan");
		expect(await agent.call("getRoadmap")).toMatchObject({
			filePath: target,
			isUntitled: false,
		});
		// Only the tab that asked showed a dialog.
		expect(b.peer.frames.some((f) => f.method === "browser.pickPath")).toBe(
			false,
		);
	});

	it("asks the tab again when the picked path would replace a non-roadmap", async () => {
		const agent = await producer();
		const created = await agent.call("createRoadmap", { title: "Plan" });
		const { peer } = await tab();
		const pkg = join(sandbox.workspace, "package.json");
		writeFileSync(pkg, '{"name":"mine"}');

		const saving = peer.call("saveFileAs", { schema: created.schema });
		const first = await peer.next((f) => f.method === "browser.pickPath");
		const mark = peer.frames.length;
		peer.send({ type: "response", id: first.id, result: { path: pkg } });
		const second = await peer.next(
			(f) => f.method === "browser.pickPath",
			mark,
		);
		expect((second.params as { title: string }).title).toContain(
			"not a roadmap",
		);
		peer.send({ type: "response", id: second.id, result: { path: null } });

		expect((await saving).filePath).toBeNull();
		expect(readFileSync(pkg, "utf-8")).toBe('{"name":"mine"}');
	});

	it("saves for a tab from the host's document, taking a newer schema only from a tab that is current", async () => {
		const agent = await producer();
		const { path, rootId } = await savedRoadmap(agent);
		const { peer, hello } = await tab();
		const base = hello.snapshot;

		// Current: its last docSync was built on the host's revision.
		const edited = structuredClone(base.schema);
		edited.title = "Synced";
		const synced = await peer.call("browser.docSync", {
			docKey: base.docKey,
			baseRevision: base.revision,
			schema: edited,
		});
		const newer = structuredClone(edited);
		newer.title = "Saved before the sync debounce";
		expect(
			await peer.call("saveFile", { schema: newer, filePath: path }),
		).toEqual({ ok: true });
		expect(onDisk(path).title).toBe("Saved before the sync debounce");

		// Behind: an agent wrote since. Its schema must not replace the agent's.
		await agent.call("createNode", { parentId: rootId, title: "By agent" });
		const behind = structuredClone(newer);
		behind.title = "From a tab that is behind";
		expect(
			await peer.call("saveFile", { schema: behind, filePath: path }),
		).toEqual({ ok: true });
		const saved = onDisk(path);
		expect(saved.title).toBe("Saved before the sync debounce");
		expect(saved.nodes[0].children).toHaveLength(2);
		expect(synced.ok).toBe(true);
	});

	it("refuses saveFile for a file that is not the open one", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		const { peer, hello } = await tab();
		const other = join(sandbox.workspace, "other.json");
		const response = await peer.call("saveFile", {
			schema: hello.snapshot.schema,
			filePath: other,
		});
		expect(response.ok).toBe(false);
		expect(existsSync(other)).toBe(false);
		expect(existsSync(path)).toBe(true);
	});

	it("forwards view commands and answers the shared and stubbed requests", async () => {
		const agent = await producer();
		const { nodeId } = await savedRoadmap(agent);
		const { peer } = await tab();

		await agent.call("revealNode", { nodeId });
		const focus = await peer.next(
			(f) =>
				f.name === "browser.view" &&
				(f.payload as { event: string }).event === "roadraven:focus-node",
		);
		expect(focus.payload).toEqual({
			event: "roadraven:focus-node",
			detail: { nodeId, align: "center", select: true, rename: false },
		});
		await agent.call("cameraFitView");
		await peer.next(
			(f) =>
				f.name === "browser.view" &&
				(f.payload as { event: string }).event === "roadraven:fit-view",
		);

		expect(
			await peer.call("setNodeAllowlist", {
				nodeIds: [],
				statusIds: [],
				statusAliases: {},
			}),
		).toEqual({ ok: true });
		expect(await peer.call("getSetupStatus")).toMatchObject({
			firstRun: false,
			offerPluginInstall: false,
			appVersion: VERSION,
		});
		expect(await peer.call("getUpdateState")).toEqual({ status: "idle" });
		expect(await peer.call("getEventApiState")).toMatchObject({
			status: "listening",
			port: host.port,
			connectedCount: 1,
		});
		await peer.call("saveSettings", { settings: { sidebarWidth: 321 } });
		expect((await peer.call("loadSettings")).settings.sidebarWidth).toBe(321);
		// The tab's emptied allowlist did not reach the event server: a live
		// event for a real node is still accepted.
		agent.send({ nodeId, status: "completed" });
		await expect
			.poll(() => useRoadmapStore.getState().nodeIndex.get(nodeId)?.status)
			.toBe("completed");

		// In the desktop contract, but not offered in browser mode (a null entry
		// in the host's table): answered like a name that is no request at all.
		const unknown = await peer.request("exportHtml", { path: "/tmp/x.html" });
		expect(unknown.error?.message).toBe('Unknown request "exportHtml".');
	});

	it("hands a tab's request to a main handler only where the routing table says so", async () => {
		const { peer } = await tab();
		for (const method of [
			// The tab answers these itself. Each has a main handler here (the
			// host's own document uses it), which a tab's request must not reach.
			"openExternal",
			"openFilePicker",
			"saveCopy",
			"setWindowTitle",
			// No request at all, own or inherited key of a table.
			"nope",
			"constructor",
			"toString",
			"__proto__",
		]) {
			const refused = await peer.request(method, {
				url: "https://example.test",
				title: "t",
			});
			expect(refused.error?.message, method).toBe(
				`Unknown request "${method}".`,
			);
			expect(refused.result, method).toBeUndefined();
		}
	});

	it("routes a tab's Import theme dialog to that tab (browser.pickPath)", async () => {
		const a = await tab();
		const b = await tab();
		const importing = a.peer.call("importTheme", { reservedIds: [] });
		const pick = await a.peer.next((f) => f.method === "browser.pickPath");
		expect(pick.params).toMatchObject({ mode: "open", extensions: ["json"] });
		a.peer.send({ type: "response", id: pick.id, result: { path: null } });
		// Cancelled, as the desktop app answers a dismissed dialog.
		expect(await importing).toEqual({ ok: false, error: null });
		expect(b.peer.frames.some((f) => f.method === "browser.pickPath")).toBe(
			false,
		);
	});

	it("tells tabs when a producer connects and disconnects", async () => {
		const { peer } = await tab();
		const agent = await producer();
		await peer.next(
			(f) =>
				f.name === "pushEventApiState" &&
				(f.payload as { connectedCount: number }).connectedCount === 1,
		);
		await agent.close();
		await peer.next(
			(f) =>
				f.name === "pushEventApiState" &&
				(f.payload as { connectedCount: number }).connectedCount === 0,
		);
		await peer.next(
			(f) =>
				f.name === "pushEventApiError" &&
				(f.payload as { type: string }).type === "disconnect",
		);
	});

	it("lists a directory for the tab's dialog: directories, then .json files", async () => {
		const agent = await producer();
		await savedRoadmap(agent);
		const { mkdirSync } = await import("node:fs");
		mkdirSync(join(sandbox.workspace, "docs"));
		writeFileSync(join(sandbox.workspace, "notes.txt"), "x");
		const { peer } = await tab();

		const listing = await peer.call("browser.listDir", { path: null });
		expect(listing.path).toBe(sandbox.workspace);
		expect(listing.parent).toBe(sandbox.base);
		expect(
			listing.entries.map((e: { name: string; kind: string }) => [
				e.name,
				e.kind,
			]),
		).toEqual([
			["docs", "dir"],
			["roadmap.json", "file"],
		]);
		expect(listing.entries[1].path).toBe(
			join(sandbox.workspace, "roadmap.json"),
		);

		const missing = await peer.call("browser.listDir", {
			path: join(sandbox.workspace, "nope"),
		});
		expect(missing).toMatchObject({ entries: [], error: "ENOENT" });
	});
});

describe("a change of the open file on disk, with nobody to ask", () => {
	beforeEach(() => start());

	it("reloads a clean document", async () => {
		const agent = await producer();
		const { path } = await savedRoadmap(agent);
		const changed = onDisk(path);
		changed.title = "Edited outside";
		writeFileSync(path, JSON.stringify(changed));

		await onExternalFileChange({ path });
		expect(useRoadmapStore.getState().schema?.title).toBe("Edited outside");
	});

	it("keeps unsaved edits and goes on saving, instead of pausing autosave for good", async () => {
		const agent = await producer();
		const { path, nodeId } = await savedRoadmap(agent);
		await agent.call("updateNodeNotes", { nodeId, notes: "mine" });
		const changed = onDisk(path);
		changed.title = "Edited outside";
		writeFileSync(path, JSON.stringify(changed));

		await onExternalFileChange({ path });
		const state = useRoadmapStore.getState();
		expect(state.autosavePaused).toBe(false);
		expect(state.externalEditPending).toBeNull();
		expect(state.schema?.title).toBe("Plan");
		await expect
			.poll(() => onDisk(path).nodes[0].children[0].notes, { timeout: 5000 })
			.toBe("mine");
		expect(hostLog.join("\n")).toContain("changed on disk");
	});
});
