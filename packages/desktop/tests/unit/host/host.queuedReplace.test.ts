// The browser-mode host, from source, over real WebSockets: a tab's New,
// Open, Close or own document that has to wait in the file-operation queue
// (another tab's Save As dialog is open) while the roadmap changes. What was
// true when the request arrived is checked again when its turn comes. Unsaved
// work the tab did not discard as it is by then stays, and the tab is told to
// look again; a file's new edits are written before the roadmap goes.
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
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

import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import { resetRefMap } from "../../../src/bun/refMap";
import { __resetSaveFileModuleForTests as resetSaveFile } from "../../../src/bun/saveFile";
import { getSentinelPath } from "../../../src/bun/sentinel";
import { type HostHandle, startHost } from "../../../src/host/index";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { resetStore } from "../../helpers/resetStore";
import {
	connect,
	type Frame,
	makeSandbox,
	type Peer,
	type Sandbox,
	settle,
} from "./hostHarness";

let sandbox: Sandbox;
let host: HostHandle;
let agent: Peer;
const peers: Peer[] = [];

async function open(url: string, options?: { origin: string }): Promise<Peer> {
	const peer = await connect(url, options);
	peers.push(peer);
	return peer;
}

async function tab(): Promise<{ peer: Peer; snapshot: DocSnapshot }> {
	const token = new URL(host.browserUrl).searchParams.get("t");
	const peer = await open(`ws://127.0.0.1:${host.port}/rpc?t=${token}`, {
		origin: `http://127.0.0.1:${host.port}`,
	});
	const hello = await peer.call("browser.hello");
	return { peer, snapshot: hello.snapshot };
}

/** An untitled roadmap with a node an agent added: work that is in no file. */
async function untitledWork(): Promise<number> {
	const created = await agent.call("createRoadmap", { title: "Agent plan" });
	await agent.call("createNode", {
		parentId: created.schema.nodes[0].id,
		title: "Agent's node",
	});
	return (await agent.call("getRoadmap")).revision;
}

/** The same roadmap saved to a file: nothing in it is unsaved. */
async function savedFile(): Promise<string> {
	await untitledWork();
	const path = join(sandbox.workspace, "plan.json");
	await agent.call("saveFileAs", { path });
	return path;
}

async function agentAdds(title: string): Promise<void> {
	const { schema } = await agent.call("getRoadmap");
	await agent.call("createNode", { parentId: schema.nodes[0].id, title });
}

async function agentTitles(): Promise<string[]> {
	const { schema } = await agent.call("getRoadmap");
	return (schema.nodes[0].children ?? []).map(
		(n: { title: string }) => n.title,
	);
}

function otherFile(): string {
	const path = join(sandbox.workspace, "other.json");
	writeFileSync(
		path,
		JSON.stringify({
			version: "1.0",
			title: "Other",
			nodes: [{ id: "o", title: "Other root", status: "not-started" }],
		}),
	);
	return path;
}

/** What a tab's Save As names: the open file, or a name for an untitled one. */
function dialogDefaults(snapshot: DocSnapshot) {
	return snapshot.filePath
		? {
				defaultPath: dirname(snapshot.filePath),
				defaultName: basename(snapshot.filePath),
			}
		: { defaultName: "roadmap.json" };
}

/**
 * A second tab's Save As with its path dialog left open: it holds the
 * file-operation queue. Returns the cancel of that dialog.
 */
async function saveAsDialogOpen(): Promise<() => void> {
	const { peer, snapshot } = await tab();
	const mark = peer.frames.length;
	peer.send({
		type: "request",
		id: "save-as",
		method: "saveFileAs",
		params: { schema: snapshot.schema, ...dialogDefaults(snapshot) },
	});
	const pick = await peer.next((f) => f.method === "browser.pickPath", mark);
	return () => peer.send({ type: "response", id: pick.id, result: null });
}

/**
 * `method` from a tab while the queue is held; the agent writes while it
 * waits, then the dialog is cancelled and the request gets its turn.
 */
async function whileQueued(
	method: string,
	params: (snapshot: DocSnapshot) => unknown,
): Promise<{ peer: Peer; response: Frame }> {
	const cancelDialog = await saveAsDialogOpen();
	const { peer, snapshot } = await tab();
	const mark = peer.frames.length;
	peer.send({
		type: "request",
		id: "queued",
		method,
		params: params(snapshot),
	});
	// The request has arrived and been checked; it now waits for its turn.
	await settle();
	expect(peer.frames.slice(mark).some((f) => f.id === "queued")).toBe(false);
	await agentAdds("Written while it waited");
	cancelDialog();
	const response = await peer.next((f) => f.id === "queued", mark);
	return { peer, response };
}

const BOTH = ["Agent's node", "Written while it waited"];

beforeEach(async () => {
	sandbox = makeSandbox();
	host = await startHost({
		webDir: sandbox.webDir,
		workspaceDir: sandbox.workspace,
		version: "0.9.5",
		port: 0,
		userSpecifiedPort: true,
		log: () => undefined,
	});
	agent = await open(JSON.parse(readFileSync(getSentinelPath(), "utf-8")).url);
	agent.send({ type: "hello", source: "claude-code", version: "0.9.5" });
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

describe("an untitled roadmap that changes after the tab's discard, while the request waits", () => {
	it("stays when New gets its turn", async () => {
		await untitledWork();
		const { peer, response } = await whileQueued("newFile", (s) => ({
			_discard: { revision: s.revision },
		}));
		expect(response.error).toMatchObject({ code: "unsaved_work" });
		expect(response.error?.message).toContain("changed");
		expect(await agentTitles()).toEqual(BOTH);
		// The tab is sent the roadmap as it is now, still marked unsaved.
		const now = await peer.next(
			(f) =>
				f.name === "browser.snapshot" &&
				(f.payload as DocSnapshot).schema?.nodes[0].children?.length === 2,
		);
		expect((now.payload as DocSnapshot).unsaved).toBe(true);
	});

	it("stays when Close gets its turn", async () => {
		await untitledWork();
		const { response } = await whileQueued("closeFile", (s) => ({
			_discard: { revision: s.revision },
		}));
		expect(response.error).toMatchObject({ code: "unsaved_work" });
		expect(await agentTitles()).toEqual(BOTH);
	});

	it("stays when Open gets its turn", async () => {
		await untitledWork();
		const path = otherFile();
		const { response } = await whileQueued("loadFile", (s) => ({
			path,
			_discard: { revision: s.revision },
		}));
		expect(response.result.data).toBeNull();
		expect(response.result.errors[0]).toMatchObject({ code: "unsaved_work" });
		expect(await agentTitles()).toEqual(BOTH);
	});

	it("still goes when nothing changed while the request waited", async () => {
		await untitledWork();
		const cancelDialog = await saveAsDialogOpen();
		const { peer, snapshot } = await tab();
		const closing = peer.call("closeFile", {
			_discard: { revision: snapshot.revision },
		});
		await settle();
		cancelDialog();
		await expect(closing).resolves.toMatchObject({ ok: true });
		expect((await agent.call("getOpenFile")).title).toBeNull();
	});
});

describe("a saved roadmap that an agent edits while a tab's request waits", () => {
	/** The edit was written to the file before the roadmap went. */
	function expectEditInFile(path: string): void {
		expect(readFileSync(path, "utf-8")).toContain("Written while it waited");
	}

	it("is written before New replaces it", async () => {
		const path = await savedFile();
		const { response } = await whileQueued("newFile", () => ({}));
		expect(response.result._sync.docKey).toContain("untitled:");
		expectEditInFile(path);
	});

	it("is written before Close closes it", async () => {
		const path = await savedFile();
		const { response } = await whileQueued("closeFile", () => ({}));
		expect(response.result).toMatchObject({ ok: true });
		expectEditInFile(path);
		expect((await agent.call("getOpenFile")).title).toBeNull();
	});

	it("is written before Open replaces it", async () => {
		const path = await savedFile();
		const other = otherFile();
		const { response } = await whileQueued("loadFile", () => ({
			path: other,
		}));
		expect(response.result.data.title).toBe("Other");
		expectEditInFile(path);
	});

	it("is written before a tab's own document replaces it", async () => {
		const path = await savedFile();
		const { response } = await whileQueued("browser.docSync", (s) => ({
			docKey: "untitled:sample-root",
			baseRevision: s.revision,
			schema: {
				version: "1.0",
				title: "Sample",
				nodes: [{ id: "sample-root", title: "Sample", status: "not-started" }],
			},
		}));
		expect(response.result).toMatchObject({ ok: true });
		expectEditInFile(path);
		expect((await agent.call("getOpenFile")).title).toBe("Sample");
	});

	it("is closed when nothing changed while the request waited", async () => {
		const path = await savedFile();
		const cancelDialog = await saveAsDialogOpen();
		const { peer } = await tab();
		const closing = peer.call("closeFile", {});
		await settle();
		cancelDialog();
		await expect(closing).resolves.toMatchObject({ ok: true });
		expect(existsSync(path)).toBe(true);
		expect((await agent.call("getOpenFile")).title).toBeNull();
	});
});

describe("a saved roadmap with an edit that autosave has not written yet", () => {
	/** A tab's rename of the root, taken by the host a moment ago. */
	async function tabRenames(title: string): Promise<void> {
		const { peer, snapshot } = await tab();
		const schema = structuredClone(snapshot.schema);
		if (schema) schema.nodes[0].title = title;
		await expect(
			peer.call("browser.docSync", {
				docKey: snapshot.docKey,
				baseRevision: snapshot.revision,
				schema,
			}),
		).resolves.toMatchObject({ ok: true });
	}

	it("is written before an agent's createRoadmap replaces it", async () => {
		const path = await savedFile();
		await tabRenames("Renamed in a tab");
		await agent.call("createRoadmap", { title: "Next plan" });
		expect(readFileSync(path, "utf-8")).toContain("Renamed in a tab");
		expect((await agent.call("getOpenFile")).title).toBe("Next plan");
	});

	it("stays when it changed while createRoadmap waited in the queue", async () => {
		const path = await savedFile();
		const cancelDialog = await saveAsDialogOpen();
		const mark = agent.frames.length;
		agent.send({
			type: "request",
			id: "create",
			method: "createRoadmap",
			params: { title: "Next plan" },
		});
		await settle();
		await tabRenames("Renamed while it waited");
		cancelDialog();
		const refused = await agent.next((f) => f.id === "create", mark);
		expect(refused.error).toMatchObject({ code: "stale_write" });
		expect((await agent.call("getOpenFile")).filePath).toBe(path);
		await agent.call("saveFile");
		await vi.waitFor(() =>
			expect(readFileSync(path, "utf-8")).toContain("Renamed while it waited"),
		);
	});

	it("stays when its edit cannot be written before createRoadmap", async () => {
		const path = await savedFile();
		// Nothing can be written over a directory.
		rmSync(path);
		mkdirSync(path);
		await agentAdds("Not in the file yet");
		const refused = await agent.request("createRoadmap", { title: "Next" });
		expect(refused.error).toMatchObject({ code: "autosave_timeout" });
		expect(await agentTitles()).toEqual([
			"Agent's node",
			"Not in the file yet",
		]);
	});
});

describe("an untitled roadmap that an agent adds to while another agent's createRoadmap waits", () => {
	it("stays, and createRoadmap is told it changed", async () => {
		await untitledWork();
		const cancelDialog = await saveAsDialogOpen();
		const mark = agent.frames.length;
		agent.send({
			type: "request",
			id: "create",
			method: "createRoadmap",
			params: { title: "Next plan" },
		});
		await settle();
		await agentAdds("Written while it waited");
		cancelDialog();
		const refused = await agent.next((f) => f.id === "create", mark);
		expect(refused.error).toMatchObject({ code: "stale_write" });
		expect(await agentTitles()).toEqual(BOTH);
	});

	it("is replaced when nothing was written while createRoadmap waited", async () => {
		await untitledWork();
		const cancelDialog = await saveAsDialogOpen();
		const creating = agent.call("createRoadmap", { title: "Next plan" });
		await settle();
		cancelDialog();
		await creating;
		expect((await agent.call("getOpenFile")).title).toBe("Next plan");
	});
});

describe("a tab's Save As that gets its turn after another tab opened a file", () => {
	it("does not write that file's roadmap under the name the tab picks", async () => {
		await untitledWork();
		const first = await tab();
		// Holds the queue while the Save As below arrives.
		const cancelDialog = await saveAsDialogOpen();
		const other = otherFile();
		const second = await tab();
		const opening = second.peer.call("loadFile", {
			path: other,
			_discard: { revision: second.snapshot.revision },
		});
		await settle();
		const mark = first.peer.frames.length;
		first.peer.send({
			type: "request",
			id: "late-save-as",
			method: "saveFileAs",
			params: { schema: first.snapshot.schema, defaultName: "roadmap.json" },
		});
		await settle();
		cancelDialog();
		expect((await opening).data.title).toBe("Other");
		const answer = await first.peer.next((f) => f.id === "late-save-as", mark);
		expect(answer.result.filePath).toBeNull();
		// No dialog was shown to it, and the open file is still the one opened.
		expect(
			first.peer.frames
				.slice(mark)
				.some((f) => f.method === "browser.pickPath"),
		).toBe(false);
		expect((await agent.call("getOpenFile")).filePath).toBe(other);
	});
});

describe("a Save As whose dialog was open while an agent wrote", () => {
	it("leaves the later edit unsaved, and autosave writes it to the new file", async () => {
		await untitledWork();
		const { peer, snapshot } = await tab();
		peer.send({
			type: "request",
			id: "save-as",
			method: "saveFileAs",
			params: { schema: snapshot.schema, defaultName: "roadmap.json" },
		});
		const pick = await peer.next((f) => f.method === "browser.pickPath");
		await agentAdds("Written while it waited");
		const path = join(sandbox.workspace, "picked.json");
		peer.send({ type: "response", id: pick.id, result: { path } });
		const saved = await peer.next((f) => f.id === "save-as");
		expect(saved.result.filePath).toBe(path);
		expect(await agentTitles()).toEqual(BOTH);
		// Nobody asks for this save: the roadmap is still marked changed.
		await vi.waitFor(
			() =>
				expect(readFileSync(path, "utf-8")).toContain(
					"Written while it waited",
				),
			{ timeout: 4000 },
		);
	});
});

describe("requests that arrive while another waits for its turn", () => {
	it("the second of two createRoadmap calls does not replace what the first just made", async () => {
		await untitledWork();
		const cancelDialog = await saveAsDialogOpen();
		const mark = agent.frames.length;
		for (const title of ["First", "Second"]) {
			agent.send({
				type: "request",
				id: `create-${title}`,
				method: "createRoadmap",
				params: { title },
			});
		}
		await settle();
		cancelDialog();
		const first = await agent.next((f) => f.id === "create-First", mark);
		const second = await agent.next((f) => f.id === "create-Second", mark);
		expect(first.error).toBeUndefined();
		expect(second.error).toMatchObject({ code: "stale_write" });
		expect((await agent.call("getOpenFile")).title).toBe("First");
	});

	it("a tab's Save As saves nothing when New got its turn between its arrival and its dialog", async () => {
		await untitledWork();
		const cancelDialog = await saveAsDialogOpen();
		const mine = await tab();
		const mark = mine.peer.frames.length;
		mine.peer.send({
			type: "request",
			id: "late-save-as",
			method: "saveFileAs",
			params: { schema: mine.snapshot.schema, defaultName: "roadmap.json" },
		});
		await settle();
		const other = await tab();
		const replacing = other.peer.call("newFile", {
			_discard: { revision: other.snapshot.revision },
		});
		await settle();
		cancelDialog();
		await replacing;
		const answer = await mine.peer.next((f) => f.id === "late-save-as", mark);
		expect(answer.result.filePath).toBeNull();
		expect(
			mine.peer.frames.slice(mark).some((f) => f.method === "browser.pickPath"),
		).toBe(false);
	});

	it("an agent's saveFileAs saves nothing when a tab's Open got its turn first", async () => {
		await untitledWork();
		const cancelDialog = await saveAsDialogOpen();
		const other = otherFile();
		const opener = await tab();
		const opening = opener.peer.call("loadFile", {
			path: other,
			_discard: { revision: opener.snapshot.revision },
		});
		await settle();
		// The tab's dialog is cancelled; the agent's save lines up behind Open.
		cancelDialog();
		const target = join(sandbox.workspace, "agent-copy.json");
		const saving = agent.request("saveFileAs", { path: target });
		expect((await opening).data.title).toBe("Other");
		expect((await saving).error).toMatchObject({ code: "save_error" });
		expect(existsSync(target)).toBe(false);
	});
});
