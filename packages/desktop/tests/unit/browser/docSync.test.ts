/** @vitest-environment jsdom */
// Browser mode: the tab's copy of the host's document. Host snapshots land
// in the real stores; local edits go back as browser.docSync.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import {
	createDocSync,
	type DocSync,
} from "../../../src/mainview/browser/docSync";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import {
	hasUnsavedEdits,
	useRoadmapStore,
} from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const FILE = "/work/plan.json";

const make = (): RoadmapSchema => ({
	version: "1.0",
	title: "Plan",
	nodes: [
		{
			id: "R",
			title: "Root",
			status: "not-started",
			children: [
				{ id: "A", title: "Alpha", status: "not-started" },
				{ id: "B", title: "Beta", status: "not-started" },
			],
		},
	],
});

function edited(change: (schema: RoadmapSchema) => void): RoadmapSchema {
	const schema = make();
	change(schema);
	return schema;
}

const child = (schema: RoadmapSchema, id: string): RoadmapNode =>
	schema.nodes[0].children?.find((n) => n.id === id) as RoadmapNode;

function snap(
	schema: RoadmapSchema | null,
	revision: number,
	over: Partial<DocSnapshot> = {},
): DocSnapshot {
	return {
		docKey: schema ? FILE : "none",
		revision,
		schema,
		filePath: schema ? FILE : null,
		isUntitled: false,
		unsaved: false,
		linkedFiles: [],
		liveEventMeta: {},
		...over,
	};
}

type Call = { method: string; params: Record<string, unknown> };

/** The transport, with the host's answers scripted per method. */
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
		of(method: string) {
			return calls.filter((c) => c.method === method);
		},
	};
}

const store = () => useRoadmapStore.getState();
const wait = (ms = 60) => vi.advanceTimersByTimeAsync(ms);

let link: ReturnType<typeof fakeLink>;
let sync: DocSync;
let stop: () => void;

beforeEach(() => {
	vi.useFakeTimers();
	resetStore();
	useHistoryStore.getState().clear();
	link = fakeLink();
	// A host that takes every edit built on its revision.
	let revision = 7;
	link.answers["browser.docSync"] = (p: { baseRevision: number }) => {
		if (p.baseRevision !== revision) return { ok: false, reason: "stale" };
		revision++;
		return { ok: true, revision };
	};
	sync = createDocSync(link, { flushWaitMs: 2000 });
	stop = sync.start();
});

afterEach(() => {
	stop();
	vi.useRealTimers();
	resetStore();
	useHistoryStore.getState().clear();
});

describe("applying the host's state", () => {
	it("loads the document of the first hello, clean and without sending it back", async () => {
		sync.applyHello(snap(make(), 7, { linkedFiles: ["/work/part.json"] }));
		expect(store().schema).toEqual(make());
		expect(store().filePath).toBe(FILE);
		expect(store().linkedFiles).toEqual(["/work/part.json"]);
		expect(store().agentRevision).toBe(7);
		expect(hasUnsavedEdits(store())).toBe(false);
		expect(sync.base()).toEqual({ docKey: FILE, revision: 7 });
		await wait(5000);
		expect(link.calls).toEqual([]);
	});

	it("leaves an empty tab empty when the host has no document", async () => {
		const seen = vi.fn();
		const off = useRoadmapStore.subscribe(seen);
		sync.applyHello(snap(null, 3));
		off();
		expect(store().schema).toBeNull();
		expect(store().agentRevision).toBe(3);
		await wait(5000);
		expect(link.calls).toEqual([]);
	});

	it("replaces the document for a snapshot of another one", async () => {
		sync.applyHello(snap(make(), 7));
		store().setSelectedNode("A");
		store().renameNode("A", "Local rename");
		// The host has the rename, so nothing is lost and nothing is asked
		// (docSync.conflict.test.ts has the other case).
		await wait();
		const other: RoadmapSchema = {
			version: "1.0",
			title: "Other",
			nodes: [{ id: "X", title: "X", status: "not-started" }],
		};
		sync.applySnapshot(
			snap(other, 9, {
				docKey: "/work/other.json",
				filePath: "/work/other.json",
			}),
		);
		expect(store().schema).toEqual(other);
		expect(store().filePath).toBe("/work/other.json");
		expect(store().selectedNodeId).toBeNull();
		expect(useHistoryStore.getState().past).toEqual([]);
		expect(hasUnsavedEdits(store())).toBe(false);
	});

	it("closes the document when the host closed it", () => {
		sync.applyHello(snap(make(), 7));
		sync.applySnapshot(snap(null, 8));
		expect(store().schema).toBeNull();
		expect(store().filePath).toBeNull();
		expect(sync.base()).toEqual({ docKey: "none", revision: 8 });
	});

	it("changes a status in place: same tree, same node objects, one statusTick", async () => {
		sync.applyHello(snap(make(), 7));
		const before = store();
		const nodeA = before.nodeIndex.get("A");
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "A").status = "completed";
					s.revision = 1;
				}),
				8,
			),
		);
		const after = store();
		expect(after.nodeIndex.get("A")).toBe(nodeA);
		expect(nodeA?.status).toBe("completed");
		expect(after.schema?.nodes).toBe(before.schema?.nodes);
		expect(after.treeData).toBe(before.treeData);
		expect(after.nodeIndex).toBe(before.nodeIndex);
		expect(after.dataKey).toBe(before.dataKey);
		expect(after.statusTick).toBe(before.statusTick + 1);
		expect(after.agentRevision).toBe(8);
		expect(after.schema?.revision).toBe(1);
		// Not dirty, not saving, not undoable, and not sent back.
		expect(hasUnsavedEdits(after)).toBe(false);
		expect(after.saveState).toBe("saved");
		expect(useHistoryStore.getState().past).toEqual([]);
		await wait(5000);
		expect(link.calls).toEqual([]);
	});

	it("applies a change of the roadmap's own keys in place", () => {
		sync.applyHello(snap(make(), 7));
		const nodes = store().schema?.nodes;
		const statusConfig = [
			{ id: "todo", label: "To do", category: "open" as const },
		];
		sync.applySnapshot(snap({ ...make(), statusConfig }, 8));
		expect(store().schema?.statusConfig).toEqual(statusConfig);
		expect(store().schema?.nodes).toBe(nodes);
	});

	it("rebuilds the tree for a structural change and keeps search, selection and camera", () => {
		sync.applyHello(snap(make(), 7));
		store().setSelectedNode("A");
		store().setFocusedNode("A");
		store().setSearchQuery("beta");
		store().setViewport({ x: 12, y: 34 }, 1.5);
		const before = store();
		sync.applySnapshot(
			snap(
				edited((s) => {
					s.nodes[0].children?.push({
						id: "C",
						title: "Beta two",
						status: "not-started",
					});
				}),
				8,
			),
		);
		const after = store();
		expect(after.dataKey).toBe(String(Number(before.dataKey) + 1));
		expect(after.treeData).not.toBe(before.treeData);
		expect(after.nodeIndex.has("C")).toBe(true);
		expect(after.selectedNodeId).toBe("A");
		expect(after.focusedNodeId).toBe("A");
		expect(after.searchQuery).toBe("beta");
		expect(after.searchMatchIds).toEqual(["B", "C"]);
		expect(after.searchCurrentIndex).toBe(0);
		expect(after.translate).toEqual({ x: 12, y: 34 });
		expect(after.zoomLevel).toBe(1.5);
		expect(hasUnsavedEdits(after)).toBe(false);
		expect(useHistoryStore.getState().past).toEqual([]);
	});

	it("moves selection to the nearest surviving ancestor when its node is gone", () => {
		sync.applyHello(snap(make(), 7));
		store().setSelectedNode("B");
		store().setFocusedNode("B");
		store().setSearchQuery("beta");
		useRoadmapStore.setState({
			pendingConfirmation: { nodeId: "B", nodeTitle: "Beta", deletedCount: 0 },
		});
		sync.applySnapshot(
			snap(
				edited((s) => {
					s.nodes[0].children = [child(s, "A")];
				}),
				8,
			),
		);
		expect(store().selectedNodeId).toBe("R");
		expect(store().focusedNodeId).toBe("R");
		expect(store().searchMatchIds).toEqual([]);
		expect(store().searchCurrentIndex).toBe(-1);
		expect(store().pendingConfirmation).toBeNull();
	});

	it("leaves the user's undo steps alone", async () => {
		sync.applyHello(snap(make(), 7));
		store().renameNode("A", "Renamed here");
		await wait();
		expect(useHistoryStore.getState().past.length).toBe(1);
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "A").title = "Renamed here";
					child(s, "B").status = "blocked";
				}),
				9,
			),
		);
		expect(useHistoryStore.getState().past.length).toBe(1);
		store().undo();
		expect(store().nodeIndex.get("A")?.title).toBe("Alpha");
		expect(store().nodeIndex.get("B")?.status).toBe("blocked");
	});

	it("ignores a snapshot older than what the tab already has", () => {
		sync.applyHello(snap(make(), 7));
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "A").status = "completed";
				}),
				6,
			),
		);
		expect(store().nodeIndex.get("A")?.status).toBe("not-started");
		expect(sync.base().revision).toBe(7);
	});

	it("takes a hello with a lower revision: the host started over", () => {
		sync.applyHello(snap(make(), 70));
		sync.applyHello(
			snap(
				edited((s) => {
					child(s, "A").status = "completed";
				}),
				2,
			),
		);
		expect(store().nodeIndex.get("A")?.status).toBe("completed");
		expect(sync.base().revision).toBe(2);
	});

	it("takes live-event marks from a snapshot of the same revision", () => {
		sync.applyHello(snap(make(), 7));
		const liveEventMeta = { A: { lastEventAt: 123, source: "agent" } };
		const statusTick = store().statusTick;
		sync.applySnapshot(snap(make(), 7, { liveEventMeta }));
		expect(store().liveEventMeta).toEqual(liveEventMeta);
		expect(store().statusTick).toBe(statusTick);
	});

	it("keeps the view when an unsaved document is saved to a file by someone else", () => {
		const untitled = { docKey: "untitled:R", filePath: null, isUntitled: true };
		sync.applyHello(snap(make(), 7, untitled));
		expect(store().isUntitled).toBe(true);
		store().setSelectedNode("A");
		const dataKey = store().dataKey;
		sync.applySnapshot(snap(make(), 8));
		expect(store().filePath).toBe(FILE);
		expect(store().isUntitled).toBe(false);
		expect(store().selectedNodeId).toBe("A");
		expect(store().dataKey).toBe(dataKey);
	});

	it("replaces an unsaved document with an unrelated unsaved one", () => {
		sync.applyHello(
			snap(make(), 7, {
				docKey: "untitled:R",
				filePath: null,
				isUntitled: true,
			}),
		);
		store().setSelectedNode("A");
		const fresh: RoadmapSchema = {
			version: "1.0",
			title: "Untitled Roadmap",
			nodes: [{ id: "N", title: "Untitled", status: "not-started" }],
		};
		sync.applySnapshot(
			snap(fresh, 8, {
				docKey: "untitled:N",
				filePath: null,
				isUntitled: true,
			}),
		);
		expect(store().schema).toEqual(fresh);
		expect(store().selectedNodeId).toBeNull();
	});

	it("tells listeners after each applied state", () => {
		const applied = vi.fn();
		sync.onApplied(applied);
		sync.applyHello(snap(make(), 7));
		sync.applySnapshot(snap(make(), 8));
		expect(applied).toHaveBeenCalledTimes(2);
	});
});

describe("sending local edits", () => {
	it("sends one docSync after the debounce, built on the host's revision", async () => {
		sync.applyHello(snap(make(), 7));
		store().updateNodeStatus("A", "in-progress");
		store().updateNodeNotes("A", "typed");
		await wait(30);
		expect(link.calls).toEqual([]);
		await wait(30);
		const sent = link.of("browser.docSync");
		expect(sent.length).toBe(1);
		expect(sent[0].params.docKey).toBe(FILE);
		expect(sent[0].params.baseRevision).toBe(7);
		expect(child(sent[0].params.schema as RoadmapSchema, "A")).toMatchObject({
			status: "in-progress",
			notes: "typed",
		});
		expect(sync.base()).toEqual({ docKey: FILE, revision: 8 });
		expect(store().agentRevision).toBe(8);
		await wait(5000);
		expect(link.of("browser.docSync").length).toBe(1);
	});

	it("sends a later edit on the revision the host answered with", async () => {
		sync.applyHello(snap(make(), 7));
		store().renameNode("A", "One");
		await wait();
		store().renameNode("A", "Two");
		await wait();
		expect(
			link.of("browser.docSync").map((c) => c.params.baseRevision),
		).toEqual([7, 8]);
	});

	it("does not resend when its own edit comes back as a snapshot", async () => {
		sync.applyHello(snap(make(), 7));
		store().updateNodeStatus("A", "completed");
		await wait();
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "A").status = "completed";
				}),
				8,
			),
		);
		await wait(5000);
		expect(link.of("browser.docSync").length).toBe(1);
	});

	it("does not send an edit that was taken back before the debounce ran out", async () => {
		sync.applyHello(snap(make(), 7));
		store().updateNodeStatus("A", "completed");
		store().updateNodeStatus("A", "not-started");
		await wait(5000);
		expect(link.calls).toEqual([]);
	});

	it("sends at once when the tab is hidden or left", async () => {
		sync.applyHello(snap(make(), 7));
		store().updateNodeStatus("A", "completed");
		window.dispatchEvent(new Event("pagehide"));
		expect(link.of("browser.docSync").length).toBe(1);
		await wait();
		store().updateNodeStatus("B", "completed");
		vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		document.dispatchEvent(new Event("visibilitychange"));
		expect(link.of("browser.docSync").length).toBe(2);
	});

	it("merges a snapshot that arrives before the edit was sent, then sends on the new base", async () => {
		sync.applyHello(snap(make(), 7));
		store().updateNodeStatus("A", "in-progress");
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "B").status = "completed";
				}),
				8,
			),
		);
		expect(store().nodeIndex.get("A")?.status).toBe("in-progress");
		expect(store().nodeIndex.get("B")?.status).toBe("completed");
		// The tab's own edit is still unsaved.
		expect(hasUnsavedEdits(store())).toBe(true);
		link.answers["browser.docSync"] = () => ({ ok: true, revision: 9 });
		await wait();
		const sent = link.of("browser.docSync");
		expect(sent.length).toBe(1);
		expect(sent[0].params.baseRevision).toBe(8);
		const schema = sent[0].params.schema as RoadmapSchema;
		expect(child(schema, "A").status).toBe("in-progress");
		expect(child(schema, "B").status).toBe("completed");
	});

	it("rebases an edit the host refused as stale and sends it again", async () => {
		sync.applyHello(snap(make(), 7));
		link.answers["browser.docSync"] = (p: { baseRevision: number }) =>
			p.baseRevision === 8
				? { ok: true, revision: 9 }
				: { ok: false, reason: "stale" };
		store().renameNode("A", "Renamed here");
		await wait();
		expect(link.of("browser.docSync").length).toBe(1);
		// Refused: nothing more goes out until the host's snapshot is here.
		await wait(500);
		expect(link.of("browser.docSync").length).toBe(1);
		sync.applySnapshot(
			snap(
				edited((s) => {
					s.nodes[0].children?.push({
						id: "C",
						title: "From agent",
						status: "not-started",
					});
				}),
				8,
			),
		);
		await wait();
		const sent = link.of("browser.docSync");
		expect(sent.length).toBe(2);
		expect(sent[1].params.baseRevision).toBe(8);
		const schema = sent[1].params.schema as RoadmapSchema;
		expect(schema.nodes[0].children?.map((c) => c.title)).toEqual([
			"Renamed here",
			"Beta",
			"From agent",
		]);
		expect(store().nodeIndex.has("C")).toBe(true);
		expect(sync.base().revision).toBe(9);
		expect(link.of("browser.hello")).toEqual([]);
	});

	it("asks for the host's state when the snapshot a refusal announced does not come", async () => {
		sync.applyHello(snap(make(), 7));
		link.answers["browser.docSync"] = (p: { baseRevision: number }) =>
			p.baseRevision === 9
				? { ok: true, revision: 10 }
				: { ok: false, reason: "stale" };
		link.answers["browser.hello"] = () => ({
			snapshot: snap(
				edited((s) => {
					child(s, "B").status = "blocked";
				}),
				9,
			),
		});
		store().updateNodeStatus("A", "completed");
		await wait();
		expect(link.of("browser.hello")).toEqual([]);
		await wait(1000);
		expect(link.of("browser.hello").length).toBe(1);
		await wait();
		expect(store().nodeIndex.get("B")?.status).toBe("blocked");
		expect(link.of("browser.docSync").at(-1)?.params.baseRevision).toBe(9);
		expect(sync.base().revision).toBe(10);
	});

	it("keeps edits made while disconnected and merges them on reconnect", async () => {
		sync.applyHello(snap(make(), 7));
		link.open = false;
		store().renameNode("A", "Offline rename");
		await wait(5000);
		expect(link.calls).toEqual([]);
		link.open = true;
		link.answers["browser.docSync"] = () => ({ ok: true, revision: 3 });
		// A restarted host: lower revision, and it changed something meanwhile.
		sync.applyHello(
			snap(
				edited((s) => {
					child(s, "B").status = "completed";
				}),
				2,
			),
		);
		await wait();
		const sent = link.of("browser.docSync");
		expect(sent.length).toBe(1);
		expect(sent[0].params.baseRevision).toBe(2);
		expect(child(sent[0].params.schema as RoadmapSchema, "A").title).toBe(
			"Offline rename",
		);
		expect(store().nodeIndex.get("B")?.status).toBe("completed");
	});

	it("has the host take a document the tab made by itself", async () => {
		sync.applyHello(snap(make(), 7));
		const blank: RoadmapSchema = {
			version: "1.0",
			title: "Untitled Roadmap",
			nodes: [{ id: "N", title: "Untitled", status: "not-started" }],
		};
		let answerNewFile: (value: unknown) => void = () => undefined;
		link.answers.newFile = () =>
			new Promise((resolve) => {
				answerNewFile = resolve;
			});
		link.answers["browser.docSync"] = () => ({ ok: true, revision: 9 });
		const sample: RoadmapSchema = {
			version: "1.0",
			title: "Sample",
			nodes: [{ id: "S", title: "Sample root", status: "not-started" }],
		};
		// What useFileActions.loadSampleAsUntitled does.
		store().loadSchema(sample, null);
		useRoadmapStore.setState({ isUntitled: true });
		await wait();
		expect(link.calls.map((c) => c.method)).toEqual(["newFile"]);
		// The host announces its new blank document before it answers; the
		// sample must survive that.
		sync.applySnapshot(
			snap(blank, 8, {
				docKey: "untitled:N",
				filePath: null,
				isUntitled: true,
			}),
		);
		expect(store().schema?.title).toBe("Sample");
		answerNewFile({
			data: blank,
			filePath: null,
			_sync: { docKey: "untitled:N", revision: 8 },
		});
		await wait();
		expect(link.calls.map((c) => c.method)).toEqual([
			"newFile",
			"browser.docSync",
		]);
		expect(link.of("browser.docSync")[0].params).toMatchObject({
			docKey: "untitled:N",
			baseRevision: 8,
			schema: sample,
		});
		expect(store().schema?.title).toBe("Sample");
		// The host names an unsaved document after its first root.
		expect(sync.base()).toEqual({ docKey: "untitled:S", revision: 9 });
	});

	it("takes the host's state again when the tab closed its document on its own", async () => {
		sync.applyHello(snap(make(), 7));
		link.answers["browser.hello"] = () => ({ snapshot: snap(make(), 7) });
		store().closeSchema();
		await wait(1100);
		expect(link.of("browser.hello").length).toBe(1);
		expect(store().schema).toEqual(make());
	});
});

describe("document calls of the tab (gate)", () => {
	const forwardOk = () =>
		vi.fn(async (_params?: unknown) => ({ ok: true }) as unknown);

	it("answers a save with nothing of the tab's to save, and takes back the saving mark", async () => {
		sync.applyHello(snap(make(), 7));
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "A").status = "completed";
				}),
				8,
			),
		);
		const forward = forwardOk();
		// useAutosave marks the document right before it calls saveFile.
		store().setSaveState("saving");
		const result = sync.gate(
			"saveFile",
			{ schema: store().schema, filePath: FILE },
			forward,
		);
		expect(store().saveState).toBe("saved");
		await expect(result).resolves.toEqual({ ok: true });
		expect(forward).not.toHaveBeenCalled();
		expect(link.calls).toEqual([]);
	});

	it("sends unsent edits first, then asks the host to save what it now has", async () => {
		sync.applyHello(snap(make(), 7));
		store().renameNode("A", "Renamed here");
		const stale = store().schema;
		const forward = forwardOk();
		const saving = sync.gate(
			"saveFile",
			{ schema: stale, filePath: FILE },
			forward,
		);
		await wait();
		await expect(saving).resolves.toEqual({ ok: true });
		expect(link.of("browser.docSync").length).toBe(1);
		expect(forward).toHaveBeenCalledTimes(1);
		expect(forward.mock.calls[0][0]).toMatchObject({
			filePath: FILE,
			_sync: { docKey: FILE, revision: 8 },
		});
		// Saved once: the next sweep has nothing to do.
		const again = forwardOk();
		await sync.gate(
			"saveFile",
			{ schema: store().schema, filePath: FILE },
			again,
		);
		expect(again).not.toHaveBeenCalled();
	});

	it("saves the merged document, not the one autosave captured before the merge", async () => {
		sync.applyHello(snap(make(), 7));
		link.answers["browser.docSync"] = (p: { baseRevision: number }) =>
			p.baseRevision === 8
				? { ok: true, revision: 9 }
				: { ok: false, reason: "stale" };
		store().updateNodeStatus("A", "in-progress");
		const captured = structuredClone(store().schema);
		const forward = forwardOk();
		const saving = sync.gate(
			"saveFile",
			{ schema: captured, filePath: FILE },
			forward,
		);
		await wait(10);
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "B").status = "completed";
				}),
				8,
			),
		);
		await wait(300);
		await saving;
		const sent = (forward.mock.calls[0][0] as { schema: RoadmapSchema }).schema;
		expect(child(sent, "A").status).toBe("in-progress");
		expect(child(sent, "B").status).toBe("completed");
	});

	it("keeps the tab dirty when the host's save fails, and saves again next time", async () => {
		sync.applyHello(snap(make(), 7));
		store().updateNodeNotes("A", "note");
		const failing = vi.fn(async () => ({ ok: false, error: "disk full" }));
		const first = sync.gate(
			"saveFile",
			{ schema: store().schema, filePath: FILE },
			failing,
		);
		await wait();
		await expect(first).resolves.toEqual({ ok: false, error: "disk full" });
		const retry = forwardOk();
		await sync.gate(
			"saveFile",
			{ schema: store().schema, filePath: FILE },
			retry,
		);
		expect(retry).toHaveBeenCalledTimes(1);
	});

	it("passes a save the user asked for even with nothing unsent", async () => {
		sync.applyHello(snap(make(), 7));
		window.dispatchEvent(new CustomEvent("roadraven:trigger-save"));
		const forward = forwardOk();
		await sync.gate(
			"saveFile",
			{ schema: store().schema, filePath: FILE },
			forward,
		);
		expect(forward).toHaveBeenCalledTimes(1);
		const next = forwardOk();
		await sync.gate(
			"saveFile",
			{ schema: store().schema, filePath: FILE },
			next,
		);
		expect(next).not.toHaveBeenCalled();
	});

	it("fails a save while the tab's edits cannot reach the host", async () => {
		sync.applyHello(snap(make(), 7));
		link.open = false;
		store().renameNode("A", "Offline");
		const forward = forwardOk();
		await expect(
			sync.gate(
				"saveFile",
				{ schema: store().schema, filePath: FILE },
				forward,
			),
		).rejects.toThrow("has not received this tab's edits");
		expect(forward).not.toHaveBeenCalled();
		await expect(sync.flush()).resolves.toBe(false);
	});

	it("gives up a flush the host never accepts", async () => {
		sync.applyHello(snap(make(), 7));
		link.answers["browser.docSync"] = () => ({ ok: false, reason: "stale" });
		link.answers["browser.hello"] = () => ({ snapshot: snap(make(), 7) });
		store().renameNode("A", "Never accepted");
		const flushed = sync.flush();
		await wait(2500);
		await expect(flushed).resolves.toBe(false);
	});

	it("holds snapshots back while the tab opens a file, then knows the answer's state", async () => {
		sync.applyHello(snap(make(), 7));
		const other: RoadmapSchema = {
			version: "1.0",
			title: "Other",
			nodes: [{ id: "X", title: "X", status: "not-started" }],
		};
		const otherSnap = snap(other, 9, {
			docKey: "/work/other.json",
			filePath: "/work/other.json",
		});
		let answer: (value: unknown) => void = () => undefined;
		const forward = vi.fn(
			() =>
				new Promise<unknown>((resolve) => {
					answer = resolve;
				}),
		);
		const loading = sync.gate(
			"loadFile",
			{ path: "/work/other.json" },
			forward,
		);
		await wait(0);
		expect(forward).toHaveBeenCalledWith({ path: "/work/other.json" });
		// The host announces the new document before it answers the call.
		sync.applySnapshot(otherSnap);
		expect(store().filePath).toBe(FILE);
		answer({
			data: other,
			filePath: "/work/other.json",
			_sync: { docKey: "/work/other.json", revision: 9 },
		});
		const response = (await loading) as {
			data: RoadmapSchema;
			filePath: string;
		};
		// The caller applies the answer in the same turn (useFileActions).
		store().loadSchema(response.data, response.filePath);
		store().setSelectedNode("X");
		await wait(5000);
		expect(sync.base()).toEqual({ docKey: "/work/other.json", revision: 9 });
		expect(store().schema).toEqual(other);
		// The held snapshot found the document already there: nothing reloaded.
		expect(store().selectedNodeId).toBe("X");
		expect(store().agentRevision).toBe(9);
		expect(link.calls).toEqual([]);
	});

	it("takes the host's state again after a document call whose answer has no stamp", async () => {
		sync.applyHello(snap(make(), 7));
		const other: RoadmapSchema = {
			version: "1.0",
			title: "Other",
			nodes: [{ id: "X", title: "X", status: "not-started" }],
		};
		link.answers["browser.hello"] = () => ({
			snapshot: snap(other, 9, {
				docKey: "/work/other.json",
				filePath: "/work/other.json",
			}),
		});
		const response = (await sync.gate(
			"loadFile",
			{ path: "/work/other.json" },
			async () => ({
				data: other,
				filePath: "/work/other.json",
			}),
		)) as { data: RoadmapSchema };
		store().loadSchema(response.data, "/work/other.json");
		await wait(1200);
		expect(link.calls.map((c) => c.method)).toEqual(["browser.hello"]);
		expect(sync.base()).toEqual({ docKey: "/work/other.json", revision: 9 });
	});

	it("follows a Save As: the document's key becomes the file", async () => {
		const untitled = { docKey: "untitled:R", filePath: null, isUntitled: true };
		sync.applyHello(snap(make(), 7, untitled));
		store().renameNode("A", "Named");
		const forward = vi.fn(async (_params?: unknown) => ({
			filePath: "/work/new.json",
			_sync: { docKey: "/work/new.json", revision: 9 },
		}));
		const saving = sync.gate(
			"saveFileAs",
			{ schema: store().schema, defaultName: "roadmap.json" },
			forward,
		);
		await wait();
		await saving;
		expect(forward.mock.calls[0][0]).toMatchObject({
			defaultName: "roadmap.json",
			_sync: { docKey: "untitled:R", revision: 8 },
		});
		// What useFileActions.saveAsSerialized does with the answer.
		useRoadmapStore.setState({ filePath: "/work/new.json", isUntitled: false });
		await wait(5000);
		expect(sync.base()).toEqual({ docKey: "/work/new.json", revision: 9 });
		expect(link.of("browser.hello")).toEqual([]);
		expect(link.of("browser.docSync").length).toBe(1);
		// Saved by the Save As: the next autosave sweep stays in the tab.
		const sweep = forwardOk();
		await sync.gate(
			"saveFile",
			{ schema: store().schema, filePath: "/work/new.json" },
			sweep,
		);
		expect(sweep).not.toHaveBeenCalled();
	});

	it("keeps the old state when a Save As is cancelled", async () => {
		const untitled = { docKey: "untitled:R", filePath: null, isUntitled: true };
		sync.applyHello(snap(make(), 7, untitled));
		await sync.gate("saveFileAs", { schema: store().schema }, async () => ({
			filePath: null,
			_sync: { docKey: "untitled:R", revision: 7 },
		}));
		await wait(5000);
		expect(sync.base()).toEqual({ docKey: "untitled:R", revision: 7 });
		expect(link.calls).toEqual([]);
	});

	it("follows a Close File", async () => {
		sync.applyHello(snap(make(), 7));
		await sync.gate("closeFile", {}, async () => ({
			ok: true,
			_sync: { docKey: "none", revision: 8 },
		}));
		store().closeSchema();
		await wait(5000);
		expect(sync.base()).toEqual({ docKey: "none", revision: 8 });
		expect(link.calls).toEqual([]);
	});

	it("lets snapshots through again after a document call that failed", async () => {
		sync.applyHello(snap(make(), 7));
		await expect(
			sync.gate("loadFile", { path: "/nope.json" }, async () => {
				throw new Error("Connection to RoadRaven lost");
			}),
		).rejects.toThrow("lost");
		await wait();
		sync.applySnapshot(
			snap(
				edited((s) => {
					child(s, "A").status = "completed";
				}),
				8,
			),
		);
		expect(store().nodeIndex.get("A")?.status).toBe("completed");
	});
});
