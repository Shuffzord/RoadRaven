// Browser mode, end to end: the package as it is published (dist/index.js,
// dist/host.js, dist/web) started over stdio by the MCP SDK client, with a
// temporary user data folder and no desktop app. Builds the three outputs
// first, so it runs the code of this checkout.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { getSentinelPath, getUserDataDir } from "../src/userData";

const PKG = join(__dirname, "..");
const DIST = join(PKG, "dist");
const ENTRY = join(DIST, "index.js");

const BUILD_TIMEOUT_MS = 300_000;
const TEST_TIMEOUT_MS = 60_000;

beforeAll(() => {
	const build = spawnSync("bun", ["run", "build"], {
		cwd: PKG,
		encoding: "utf8",
		timeout: BUILD_TIMEOUT_MS,
	});
	expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);
	for (const file of ["index.js", "host.js", join("web", "index.html")]) {
		expect(existsSync(join(DIST, file)), `dist/${file}`).toBe(true);
	}
}, BUILD_TIMEOUT_MS);

// A port nothing listens on, so the test neither meets a RoadRaven that runs
// on this machine nor takes 47921 from the desktop package's own tests.
function freePort(): Promise<number> {
	return new Promise((resolve) => {
		const probe = createServer();
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address() as AddressInfo;
			probe.close(() => resolve(port));
		});
	});
}

type ToolResult = {
	content: { type: string; text: string }[];
	isError?: boolean;
};

interface Server {
	client: Client;
	pid: number;
	stderr: () => string;
	/** A tool's JSON answer; throws on an error answer. */
	call<T = Record<string, unknown>>(
		name: string,
		args?: Record<string, unknown>,
	): Promise<T>;
	/** A tool's answer as text, error or not. */
	text(name: string, args?: Record<string, unknown>): Promise<string>;
}

interface Status {
	ok: boolean;
	pid?: number;
	url?: string;
	mode?: string;
	browserUrl?: string;
}

describe("browser mode (no desktop app running)", () => {
	let sandbox: string;
	let workspace: string;
	let env: Record<string, string>;
	const saved = { ...process.env };
	const servers: Server[] = [];
	const children: ChildProcess[] = [];

	beforeEach(async () => {
		sandbox = realpathSync(mkdtempSync(join(tmpdir(), "rr-browser-e2e-")));
		workspace = join(sandbox, "workspace");
		mkdirSync(workspace);
		const userData = {
			HOME: join(sandbox, "home"),
			USERPROFILE: join(sandbox, "home"),
			LOCALAPPDATA: join(sandbox, "home", "AppData", "Local"),
			XDG_CONFIG_HOME: join(sandbox, "home", ".config"),
		};
		env = {
			...(process.env as Record<string, string>),
			...userData,
			ROADRAVEN_EVENT_PORT: String(await freePort()),
			ROADRAVEN_NO_OPEN: "1",
		};
		delete env.ROADRAVEN_WORKSPACE;
		delete env.ROADRAVEN_FILE;
		// The same folder in this process, for getUserDataDir() below.
		Object.assign(process.env, userData);
	});

	afterEach(async () => {
		for (const server of servers.splice(0)) {
			await server.client.close();
		}
		for (const child of children.splice(0)) child.kill("SIGKILL");
		process.env = { ...saved };
		rmSync(sandbox, { recursive: true, force: true });
	});

	async function start(entry = ENTRY): Promise<Server> {
		const transport = new StdioClientTransport({
			command: process.execPath,
			args: [entry],
			env,
			cwd: workspace,
			stderr: "pipe",
		});
		let stderr = "";
		transport.stderr?.on("data", (chunk) => {
			stderr += String(chunk);
		});
		const client = new Client({ name: "browser-mode-e2e", version: "0.0.0" });
		await client.connect(transport);
		const text = async (name: string, args: Record<string, unknown> = {}) => {
			const res = (await client.callTool({
				name,
				arguments: args,
			})) as ToolResult;
			return res.content[0].text;
		};
		const server: Server = {
			client,
			pid: transport.pid as number,
			stderr: () => stderr,
			text,
			async call(name, args) {
				const answer = await text(name, args);
				if (answer.startsWith("Error (")) throw new Error(`${name}: ${answer}`);
				return JSON.parse(answer);
			},
		};
		servers.push(server);
		return server;
	}

	async function stop(server: Server): Promise<void> {
		servers.splice(servers.indexOf(server), 1);
		await server.client.close();
	}

	const status = (server: Server) => server.call<Status>("getEventApiStatus");

	it(
		"serves all 22 tools, saves into the workspace and shows the canvas in a browser",
		async () => {
			const spawnedAt = performance.now();
			const server = await start();

			const { tools } = await server.client.listTools();
			expect(tools).toHaveLength(22);

			await server.call("createRoadmap", { title: "Browser mode" });
			const created = await server.call<{
				schema: { nodes: { id: string }[] };
			}>("getRoadmap");
			const rootId = created.schema.nodes[0].id;
			const { nodeId } = await server.call<{ nodeId: string }>("createNode", {
				parentId: rootId,
				title: "First task",
			});
			await server.call("updateNodeStatus", { nodeId, status: "active" });
			const firstStatusMs = Math.round(performance.now() - spawnedAt);
			// Written straight to stderr: the default reporter drops a passing
			// test's console output, and this number is the point of printing it.
			process.stderr.write(
				`browser mode: process spawn -> first successful updateNodeStatus in ${firstStatusMs} ms\n`,
			);

			const node = await server.call<{ node: { status: string } }>("getNode", {
				nodeId,
			});
			expect(node.node.status).toBe("building");
			const roadmap = await server.call<{
				schema: { title: string; nodes: { children: { id: string }[] }[] };
			}>("getRoadmap");
			expect(roadmap.schema.title).toBe("Browser mode");
			expect(roadmap.schema.nodes[0].children.map((n) => n.id)).toContain(
				nodeId,
			);

			const target = join(workspace, "plan.json");
			const saved = await server.call<{ filePath: string }>("saveFileAs", {
				path: target,
			});
			expect(saved.filePath).toBe(target);
			const onDisk = JSON.parse(readFileSync(target, "utf8"));
			expect(onDisk.title).toBe("Browser mode");
			expect(JSON.stringify(onDisk)).toContain(nodeId);
			const open = await server.call<{ filePath: string }>("getOpenFile");
			expect(open.filePath).toBe(target);

			const api = await status(server);
			expect(api).toMatchObject({
				ok: true,
				pid: server.pid,
				mode: "browser",
			});
			// The Event API needs the token, so its address carries it.
			expect(api.url).toBe(
				`ws://127.0.0.1:${env.ROADRAVEN_EVENT_PORT}/?t=${new URL(api.browserUrl as string).searchParams.get("t")}`,
			);
			expect(api.browserUrl).toMatch(
				new RegExp(`^http://127\\.0\\.0\\.1:${env.ROADRAVEN_EVENT_PORT}/\\?t=`),
			);

			const page = await fetch(api.browserUrl as string, {
				headers: { Accept: "text/html" },
			});
			expect(page.status).toBe(200);
			expect(page.headers.get("content-type")).toContain("text/html");
			expect(await page.text()).toBe(
				readFileSync(join(DIST, "web", "index.html"), "utf8"),
			);
			// A client that does not ask for HTML still gets the Event API's answer.
			const probe = await fetch(
				`http://127.0.0.1:${env.ROADRAVEN_EVENT_PORT}/`,
			);
			expect(await probe.json()).toMatchObject({
				service: "roadraven-event-api",
				ok: true,
			});

			// The MCP client goes away: the host stops and cleans up after itself.
			await stop(server);
			expect(existsSync(getSentinelPath())).toBe(false);
			expect(existsSync(join(getUserDataDir(), "host.lock"))).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);

	it(
		"runs one host for two servers started together, and the other takes over when it is killed",
		async () => {
			const [a, b] = await Promise.all([start(), start()]);
			const [seenByA, seenByB] = await Promise.all([status(a), status(b)]);
			expect(seenByA.ok).toBe(true);
			expect(seenByB.pid).toBe(seenByA.pid);
			const host = seenByA.pid === a.pid ? a : b;
			const other = host === a ? b : a;
			expect(seenByA.pid).toBe(host.pid);
			const lock = join(getUserDataDir(), "host.lock");
			expect(JSON.parse(readFileSync(lock, "utf8")).pid).toBe(host.pid);

			// One document: what one server writes, the other reads.
			await other.call("createRoadmap", { title: "Shared" });
			const viaHost = await host.call<{ schema: { title: string } }>(
				"getRoadmap",
			);
			expect(viaHost.schema.title).toBe("Shared");

			process.kill(host.pid, "SIGKILL");
			servers.splice(servers.indexOf(host), 1);
			await host.client.close();

			// The next call of the surviving server already runs on its own host.
			const open = await other.call<{ appVersion: string }>("getOpenFile");
			expect(open.appVersion).toBeTruthy();
			expect(await status(other)).toMatchObject({
				ok: true,
				pid: other.pid,
				mode: "browser",
			});
			expect(JSON.parse(readFileSync(lock, "utf8")).pid).toBe(other.pid);
		},
		TEST_TIMEOUT_MS,
	);

	it(
		"keeps answering app_not_running from the single-file copy the desktop app installs",
		async () => {
			const copy = join(sandbox, "mcp", "roadraven-mcp.mjs");
			mkdirSync(join(sandbox, "mcp"));
			copyFileSync(ENTRY, copy);
			const server = await start(copy);

			expect((await server.client.listTools()).tools).toHaveLength(22);
			expect(await server.text("getOpenFile")).toBe(
				"Error (app_not_running): RoadRaven is not running. Start the app and retry.",
			);
			expect(existsSync(join(getUserDataDir(), "host.lock"))).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);

	it.skipIf(process.platform === "win32")(
		"keeps an unsaved roadmap when SIGTERM and the client closing arrive together",
		async () => {
			const server = await start();
			const created = await server.call<{
				schema: { nodes: Array<{ id: string }> };
			}>("createRoadmap", { title: "Two goodbyes" });
			await server.call("createNode", {
				parentId: created.schema.nodes[0].id,
				title: "Do not lose me",
			});

			// The agent host stops its MCP servers like this: a signal, and the
			// pipe closed straight after.
			process.kill(server.pid, "SIGTERM");
			await stop(server);
			await vi.waitFor(
				() => {
					expect(() => process.kill(server.pid, 0)).toThrow();
				},
				{ timeout: 10_000, interval: 50 },
			);

			const recovered = readdirSync(workspace).filter((name) =>
				name.startsWith("roadmap-recovered-"),
			);
			expect(recovered).toHaveLength(1);
			expect(readFileSync(join(workspace, recovered[0]), "utf8")).toContain(
				"Do not lose me",
			);
			expect(existsSync(getSentinelPath())).toBe(false);
			expect(existsSync(join(getUserDataDir(), "host.lock"))).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);

	it.skipIf(process.platform === "win32")(
		"writes an edit that was waiting for autosave when both goodbyes arrive together",
		async () => {
			const server = await start();
			const created = await server.call<{
				schema: { nodes: Array<{ id: string }> };
			}>("createRoadmap", { title: "Two goodbyes" });
			const { nodeId } = await server.call<{ nodeId: string }>("createNode", {
				parentId: created.schema.nodes[0].id,
				title: "First",
			});
			const target = join(workspace, "plan.json");
			await server.call("saveFileAs", { path: target });
			await server.call("updateNodeStatus", { nodeId, status: "building" });

			process.kill(server.pid, "SIGTERM");
			await stop(server);
			await vi.waitFor(
				() => {
					expect(() => process.kill(server.pid, 0)).toThrow();
				},
				{ timeout: 10_000, interval: 50 },
			);

			const saved = JSON.parse(readFileSync(target, "utf8"));
			expect(saved.nodes[0].children[0].status).toBe("building");
			expect(existsSync(getSentinelPath())).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);

	function serve(...args: string[]) {
		const child = spawn(process.execPath, [ENTRY, "serve", ...args], {
			env,
			cwd: workspace,
			stdio: ["ignore", "pipe", "pipe"],
		});
		children.push(child);
		const output = { stdout: "", stderr: "" };
		child.stdout.on("data", (chunk) => {
			output.stdout += String(chunk);
		});
		child.stderr.on("data", (chunk) => {
			output.stderr += String(chunk);
		});
		const exited = new Promise<number | null>((resolve) => {
			child.on("exit", (code) => resolve(code));
		});
		return { child, output, exited };
	}

	it(
		"serve: prints the address and the config lines, serves the page, stops on Ctrl+C",
		async () => {
			const { child, output, exited } = serve("--no-open");
			const url = await vi.waitFor(
				() => {
					const shown = /^ {2}(http:\/\/127\.0\.0\.1:\d+\/\?t=\S+)$/m.exec(
						output.stderr,
					);
					if (!shown) throw new Error(`no address yet:\n${output.stderr}`);
					return shown[1];
				},
				{ timeout: 20_000, interval: 50 },
			);

			expect(output.stderr).toContain("Open it in a browser:");
			expect(output.stderr).toContain(workspace);
			expect(output.stderr).toContain(
				"claude mcp add roadraven -- npx -y @roadraven/mcp",
			);
			expect(output.stdout).toBe("");
			const page = await fetch(url, { headers: { Accept: "text/html" } });
			expect(page.status).toBe(200);

			// An agent's server started meanwhile is a client of this host.
			const agent = await start();
			expect((await status(agent)).pid).toBe(child.pid);
			await stop(agent);

			child.kill("SIGINT");
			const code = await exited;
			// Windows has no signals: there kill() ends the process outright.
			if (process.platform !== "win32") {
				expect(code).toBe(0);
				expect(existsSync(getSentinelPath())).toBe(false);
				expect(existsSync(join(getUserDataDir(), "host.lock"))).toBe(false);
			}
		},
		TEST_TIMEOUT_MS,
	);

	it(
		"serve: says so and exits when the desktop app is already running",
		async () => {
			mkdirSync(getUserDataDir(), { recursive: true });
			// A desktop app: its Event API answers GET / with the service
			// marker, and its sentinel has no `mode` and a pid that is alive.
			const app = createHttpServer((_, res) => {
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify({ service: "roadraven-event-api", ok: true }));
			});
			await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
			const { port } = app.address() as AddressInfo;
			writeFileSync(
				getSentinelPath(),
				JSON.stringify({
					port,
					url: `ws://127.0.0.1:${port}`,
					startedAt: new Date().toISOString(),
					pid: process.pid,
				}),
			);
			const { output, exited } = serve();

			expect(await exited).toBe(0);
			app.close();
			expect(output.stderr).toContain("desktop app is already running");
			expect(output.stderr).toContain(
				"claude mcp add roadraven -- npx -y @roadraven/mcp",
			);
			expect(existsSync(join(getUserDataDir(), "host.lock"))).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);
});
