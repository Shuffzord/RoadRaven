/** @vitest-environment jsdom */
// Browser mode: the host comes back with another roadmap (or none) while the
// tab still has edits it never received. The tab keeps its copy and asks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import {
	createDocSync,
	type DocSync,
} from "../../../src/mainview/browser/docSync";
import { useReplaceStore } from "../../../src/mainview/browser/replaceStore";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const FILE = "/work/plan.json";
const OTHER_FILE = "/work/other.json";

const make = (): RoadmapSchema => ({
	version: "1.0",
	title: "Plan",
	nodes: [
		{
			id: "R",
			title: "Root",
			status: "not-started",
			children: [{ id: "A", title: "Alpha", status: "not-started" }],
		},
	],
});

const OTHER: RoadmapSchema = {
	version: "1.0",
	title: "Other",
	nodes: [{ id: "X", title: "X", status: "not-started" }],
};

function snap(
	schema: RoadmapSchema | null,
	revision: number,
	file: string | null = schema ? FILE : null,
	over: Partial<DocSnapshot> = {},
): DocSnapshot {
	return {
		docKey: file ?? (schema ? `untitled:${schema.nodes[0].id}` : "none"),
		revision,
		schema,
		filePath: file,
		isUntitled: schema !== null && file === null,
		unsaved: false,
		linkedFiles: [],
		liveEventMeta: {},
		...over,
	};
}

type Call = { method: string; params: Record<string, unknown> };

function fakeLink() {
	const calls: Call[] = [];
	const answers: Record<string, (params: never) => unknown> = {};
	return {
		open: true,
		calls,
		answers,
		isOpen() {
			return this.open;
		},
		request(method: string, params: unknown) {
			calls.push({ method, params: structuredClone(params) as Call["params"] });
			const answer = answers[method];
			if (!answer) return Promise.reject(new Error(`unscripted ${method}`));
			return Promise.resolve().then(() => answer(params as never));
		},
		methods() {
			return calls.map((c) => c.method);
		},
	};
}

const store = () => useRoadmapStore.getState();
const pending = () => useReplaceStore.getState().pending;
const wait = (ms = 60) => vi.advanceTimersByTimeAsync(ms);

let link: ReturnType<typeof fakeLink>;
let sync: DocSync;
let stop: () => void;

/** The tab on plan.json with a rename the host never got, then offline. */
function editOffline(): void {
	sync.applyHello(snap(make(), 7));
	link.open = false;
	store().renameNode("A", "Renamed offline");
}

beforeEach(() => {
	vi.useFakeTimers();
	resetStore();
	useHistoryStore.getState().clear();
	useReplaceStore.setState({ pending: null });
	link = fakeLink();
	link.answers["browser.docSync"] = (p: { baseRevision: number }) => ({
		ok: true,
		revision: p.baseRevision + 1,
	});
	sync = createDocSync(link, { flushWaitMs: 2000 });
	stop = sync.start();
});

afterEach(() => {
	stop();
	vi.useRealTimers();
	resetStore();
	useReplaceStore.setState({ pending: null });
});

describe("the host has another document and the tab has unsent edits", () => {
	it("keeps the tab's copy and asks, instead of replacing it", async () => {
		editOffline();
		link.open = true;
		sync.applyHello(snap(OTHER, 2, OTHER_FILE));
		expect(store().filePath).toBe(FILE);
		expect(store().nodeIndex.get("A")?.title).toBe("Renamed offline");
		expect(pending()).toMatchObject({
			hostFile: OTHER_FILE,
			hostHasDocument: true,
			mineFile: FILE,
		});
		// Until the user chooses: nothing is sent, autosave waits.
		expect(store().autosavePaused).toBe(true);
		await wait(5000);
		expect(link.calls).toEqual([]);
		await expect(sync.flush()).resolves.toBe(false);
	});

	it("asks the same way when the host has no document at all", () => {
		editOffline();
		link.open = true;
		sync.applyHello(snap(null, 1));
		expect(store().nodeIndex.get("A")?.title).toBe("Renamed offline");
		expect(pending()).toMatchObject({ hostFile: null, hostHasDocument: false });
	});

	it("asks for a snapshot too, not only for the hello of a reconnect", async () => {
		sync.applyHello(snap(make(), 7));
		link.answers["browser.docSync"] = () => ({
			ok: false,
			reason: "doc_changed",
		});
		store().renameNode("A", "Typed as the agent opened another file");
		await wait();
		sync.applySnapshot(snap(OTHER, 9, OTHER_FILE));
		expect(store().filePath).toBe(FILE);
		expect(pending()).not.toBeNull();
	});

	it("lets an edit that is on its way to the host decide first", async () => {
		sync.applyHello(snap(make(), 7));
		let answer: (value: unknown) => void = () => undefined;
		link.answers["browser.docSync"] = () =>
			new Promise((resolve) => {
				answer = resolve;
			});
		store().renameNode("A", "Sent in time");
		await wait();
		// The host took the edit, then opened another file: nothing is lost.
		sync.applySnapshot(snap(OTHER, 9, OTHER_FILE));
		expect(pending()).toBeNull();
		expect(store().filePath).toBe(FILE);
		answer({ ok: true, revision: 8 });
		await wait();
		expect(pending()).toBeNull();
		expect(store().filePath).toBe(OTHER_FILE);
	});

	it("stays silent when the tab has nothing unsent", () => {
		sync.applyHello(snap(make(), 7));
		sync.applyHello(snap(OTHER, 2, OTHER_FILE));
		expect(pending()).toBeNull();
		expect(store().schema).toEqual(OTHER);
	});

	it("\"Use the host's\" drops the edits and shows the host's newest document", async () => {
		editOffline();
		link.open = true;
		sync.applyHello(snap(OTHER, 2, OTHER_FILE));
		// The host moves on while the user reads the question.
		const newer = structuredClone(OTHER);
		newer.nodes[0].status = "completed";
		sync.applySnapshot(snap(newer, 3, OTHER_FILE));
		expect(store().filePath).toBe(FILE);
		pending()?.resolve("host");
		expect(pending()).toBeNull();
		expect(store().schema).toEqual(newer);
		expect(store().filePath).toBe(OTHER_FILE);
		expect(store().autosavePaused).toBe(false);
		expect(sync.base()).toEqual({ docKey: OTHER_FILE, revision: 3 });
		await wait(5000);
		expect(link.calls).toEqual([]);
	});

	it("\"Use the host's\" closes the tab's document when the host has none", () => {
		editOffline();
		link.open = true;
		sync.applyHello(snap(null, 1));
		pending()?.resolve("host");
		expect(store().schema).toBeNull();
		expect(pending()).toBeNull();
	});

	it('"Keep mine" reopens the tab\'s file on the host and sends the edits', async () => {
		editOffline();
		link.open = true;
		sync.applyHello(snap(OTHER, 2, OTHER_FILE));
		// The file on disk moved on too while the tab was away.
		const onDisk = make();
		onDisk.nodes[0].status = "completed";
		link.answers.loadFile = () => ({
			data: onDisk,
			filePath: FILE,
			linkedFiles: [],
			_sync: { docKey: FILE, revision: 3 },
		});
		pending()?.resolve("mine");
		await wait();
		// With the user's word about the roadmap the host had when they chose.
		expect(link.calls[0]).toEqual({
			method: "loadFile",
			params: { path: FILE, _discard: { revision: 2 } },
		});
		expect(pending()).toBeNull();
		expect(store().autosavePaused).toBe(false);
		// Both the user's rename and what the file had gained.
		expect(store().nodeIndex.get("A")?.title).toBe("Renamed offline");
		expect(store().nodeIndex.get("R")?.status).toBe("completed");
		const sent = link.calls.find((c) => c.method === "browser.docSync");
		expect(sent?.params).toMatchObject({ docKey: FILE, baseRevision: 3 });
		expect((sent?.params.schema as RoadmapSchema).nodes[0]).toMatchObject({
			status: "completed",
			children: [{ id: "A", title: "Renamed offline" }],
		});
		expect(sync.base()).toEqual({ docKey: FILE, revision: 4 });
	});

	it('"Keep mine" says so when the host cannot reopen the file, and keeps asking', async () => {
		editOffline();
		link.open = true;
		sync.applyHello(snap(OTHER, 2, OTHER_FILE));
		link.answers.loadFile = () => ({
			data: null,
			errors: [{ path: "", message: "gone", code: "file_read_error" }],
		});
		pending()?.resolve("mine");
		await wait();
		expect(pending()?.error).toContain("plan.json");
		expect(pending()?.busy).toBe(false);
		expect(store().nodeIndex.get("A")?.title).toBe("Renamed offline");
		expect(link.methods()).toEqual(["loadFile"]);
		// The other choice still works.
		pending()?.resolve("host");
		expect(store().schema).toEqual(OTHER);
	});

	it('"Keep mine" for an unsaved roadmap makes it the host\'s document', async () => {
		const mine = make();
		sync.applyHello(snap(mine, 7, null));
		link.open = false;
		store().renameNode("A", "Renamed offline");
		link.open = true;
		sync.applyHello(snap(OTHER, 2, OTHER_FILE));
		expect(pending()).toMatchObject({ mineFile: null, hostFile: OTHER_FILE });
		const blank: RoadmapSchema = {
			version: "1.0",
			title: "Untitled Roadmap",
			nodes: [{ id: "N", title: "Untitled", status: "not-started" }],
		};
		link.answers.newFile = () => ({
			data: blank,
			filePath: null,
			_sync: { docKey: "untitled:N", revision: 3 },
		});
		pending()?.resolve("mine");
		await wait();
		expect(link.methods()).toEqual(["newFile", "browser.docSync"]);
		expect(link.calls[1].params).toMatchObject({
			docKey: "untitled:N",
			baseRevision: 3,
		});
		expect(store().nodeIndex.get("A")?.title).toBe("Renamed offline");
		expect(pending()).toBeNull();
	});

	it("takes the question back when the host returns to the tab's document", async () => {
		editOffline();
		link.open = true;
		sync.applyHello(snap(OTHER, 2, OTHER_FILE));
		expect(pending()).not.toBeNull();
		const reopened = make();
		reopened.nodes[0].status = "blocked";
		sync.applySnapshot(snap(reopened, 3));
		expect(pending()).toBeNull();
		expect(store().autosavePaused).toBe(false);
		expect(store().nodeIndex.get("A")?.title).toBe("Renamed offline");
		expect(store().nodeIndex.get("R")?.status).toBe("blocked");
		await wait();
		expect(link.methods()).toEqual(["browser.docSync"]);
	});

	it("adopts a document the tab made while offline, without asking", async () => {
		sync.applyHello(snap(make(), 7));
		link.open = false;
		const sample: RoadmapSchema = {
			version: "1.0",
			title: "Sample",
			nodes: [{ id: "S", title: "Sample root", status: "not-started" }],
		};
		store().loadSchema(sample, null);
		useRoadmapStore.setState({ isUntitled: true });
		link.open = true;
		link.answers.newFile = () => ({
			data: OTHER,
			filePath: null,
			_sync: { docKey: "untitled:X", revision: 3 },
		});
		sync.applyHello(snap(make(), 2));
		await wait();
		expect(pending()).toBeNull();
		expect(store().schema?.title).toBe("Sample");
		expect(link.methods()).toEqual(["newFile", "browser.docSync"]);
	});
});
