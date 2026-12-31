/** @vitest-environment jsdom */
// Browser mode: the host answers a tab's edit with an error (not `stale`).
// The same payload gets the same answer, so it is sent once: the edit stays
// in the tab, the user is told, and the next send waits for a change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import {
	createDocSync,
	type DocSync,
} from "../../../src/mainview/browser/docSync";
import { HostError } from "../../../src/mainview/browser/hostLink";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { useToastStore } from "../../../src/mainview/store/toastStore";
import { resetStore } from "../../helpers/resetStore";

const FILE = "/work/plan.json";
/** A run that resends without end stops here, with a number to report. */
const STORM = 50;

const make = (): RoadmapSchema => ({
	version: "1.0",
	title: "Plan",
	statusConfig: [
		{ id: "todo", label: "To do", category: "open" },
		{ id: "review", label: "Review", category: "active" },
		{ id: "done", label: "Done", category: "done" },
	],
	nodes: [
		{
			id: "R",
			title: "Root",
			status: "todo",
			children: [{ id: "A", title: "Alpha", status: "todo" }],
		},
	],
});

function snap(
	schema: RoadmapSchema,
	revision: number,
	over: Partial<DocSnapshot> = {},
): DocSnapshot {
	return {
		docKey: FILE,
		revision,
		schema,
		filePath: FILE,
		isUntitled: false,
		unsaved: false,
		linkedFiles: [],
		liveEventMeta: {},
		...over,
	};
}

/**
 * The host's side of browser.docSync as documentHost.syncFromTab answers it:
 * an error for a schema that does not validate, `stale` for an old revision,
 * else the edit is taken. `refuses` adds a reason of the test's own.
 */
function fakeHost(revision: number) {
	const host = {
		revision,
		schema: null as RoadmapSchema | null,
		sent: [] as RoadmapSchema[],
		open: true,
		refuses: (_schema: RoadmapSchema): string | null => null,
		adopts: (): unknown => {
			throw new Error("unscripted newFile");
		},
		adoptions: 0,
		isOpen: () => host.open,
		request(method: string, params: unknown) {
			return Promise.resolve().then(() => {
				if (method === "newFile") {
					if (++host.adoptions >= STORM) host.open = false;
					return host.adopts();
				}
				if (method !== "browser.docSync") {
					throw new Error(`unscripted ${method}`);
				}
				const edit = structuredClone(params) as {
					baseRevision: number;
					schema: RoadmapSchema;
				};
				host.sent.push(edit.schema);
				if (host.sent.length >= STORM) host.open = false;
				const parsed = RoadmapSchemaSchema.safeParse(edit.schema);
				const reason = parsed.success
					? host.refuses(edit.schema)
					: `invalid schema: ${parsed.error.issues[0].message}`;
				if (reason) throw new HostError(`browser.docSync: ${reason}`);
				if (edit.baseRevision !== host.revision) {
					return { ok: false, reason: "stale" };
				}
				host.schema = edit.schema;
				return { ok: true, revision: ++host.revision };
			});
		},
	};
	return host;
}

const store = () => useRoadmapStore.getState();
const toasts = () => useToastStore.getState().toasts;
const second = () => vi.advanceTimersByTimeAsync(1000);

let host: ReturnType<typeof fakeHost>;
let sync: DocSync;
let stop: () => void;

beforeEach(() => {
	vi.useFakeTimers();
	resetStore();
	useHistoryStore.getState().clear();
	useToastStore.setState({ toasts: [] });
	host = fakeHost(7);
	sync = createDocSync(host, { flushWaitMs: 2000 });
	stop = sync.start();
});

afterEach(() => {
	stop();
	vi.useRealTimers();
	resetStore();
	useToastStore.setState({ toasts: [] });
});

describe("an edit the host answers with an error", () => {
	beforeEach(() => {
		host.refuses = (schema) =>
			schema.title.startsWith("Bad") ? "the host says no" : null;
		sync.applyHello(snap(make(), 7));
	});

	it("is sent once, stays in the tab, and the user is told why it is not saved", async () => {
		store().renameNode("A", "Mine");
		useRoadmapStore.setState((s) => ({
			schema: s.schema && { ...s.schema, title: "Bad" },
		}));
		await second();
		expect(host.sent.length).toBe(1);
		// The edit is still the tab's, and still unsent.
		expect(store().schema?.title).toBe("Bad");
		expect(store().nodeIndex.get("A")?.title).toBe("Mine");
		expect(sync.base()).toEqual({ docKey: FILE, revision: 7 });
		expect(toasts()).toHaveLength(1);
		expect(toasts()[0]).toMatchObject({ type: "file_error", count: 1 });
		expect(toasts()[0].detail).toContain("browser.docSync: the host says no");
		expect(toasts()[0].detail).toContain("not saved");
		// A save does not wait out its limit for an edit that cannot arrive.
		await expect(sync.flush()).resolves.toBe(false);
		await second();
		expect(host.sent.length).toBe(1);
	});

	it("is not sent again for a host state that leaves the tab's document as it was", async () => {
		useRoadmapStore.setState((s) => ({
			schema: s.schema && { ...s.schema, title: "Bad" },
		}));
		await second();
		// The host's revision moved without its content: nothing new to merge.
		host.revision = 8;
		sync.applySnapshot(
			snap(make(), 8, { liveEventMeta: { R: { lastEventAt: 1 } } }),
		);
		sync.applyHello(snap(make(), 8));
		await second();
		expect(host.sent.length).toBe(1);
		expect(toasts()).toHaveLength(1);
	});

	it("is sent again once a host state changes what the tab would send", async () => {
		useRoadmapStore.setState((s) => ({
			schema: s.schema && { ...s.schema, title: "Bad" },
		}));
		await second();
		const moved = make();
		moved.nodes[0].children?.push({ id: "B", title: "Beta", status: "todo" });
		host.revision = 8;
		sync.applySnapshot(snap(moved, 8));
		await second();
		// Merged with the host's new node, refused again: once per payload.
		expect(host.sent.length).toBe(2);
		expect(host.sent[1].nodes[0].children?.map((n) => n.id)).toEqual([
			"A",
			"B",
		]);
		expect(store().schema?.title).toBe("Bad");
	});

	it("is sent again once the user changes it, and a taken edit ends the matter", async () => {
		useRoadmapStore.setState((s) => ({
			schema: s.schema && { ...s.schema, title: "Bad" },
		}));
		await second();
		useRoadmapStore.setState((s) => ({
			schema: s.schema && { ...s.schema, title: "Bad still" },
		}));
		await second();
		expect(host.sent.map((s) => s.title)).toEqual(["Bad", "Bad still"]);
		useRoadmapStore.setState((s) => ({
			schema: s.schema && { ...s.schema, title: "Good" },
		}));
		await second();
		expect(host.sent.length).toBe(3);
		expect(host.schema?.title).toBe("Good");
		expect(sync.base()).toEqual({ docKey: FILE, revision: 8 });
		await expect(sync.flush()).resolves.toBe(true);
		// Back to what was refused: asked once more, and told once more.
		useRoadmapStore.setState((s) => ({
			schema: s.schema && { ...s.schema, title: "Bad" },
		}));
		await second();
		expect(host.sent.length).toBe(4);
	});
});

describe("one tab uses a status while another removes it", () => {
	const without = (schema: RoadmapSchema, id: string): RoadmapSchema => ({
		...schema,
		statusConfig: schema.statusConfig?.filter((s) => s.id !== id),
	});

	it("merges an unsent use of the status into a roadmap the host takes", async () => {
		sync.applyHello(snap(make(), 7));
		// This tab: the node goes to `review`.
		store().updateNodeStatus("A", "review");
		// Another tab removed `review`, unused there; the host took that first.
		host.revision = 8;
		sync.applySnapshot(snap(without(make(), "review"), 8));
		await second();
		// The status in use is back on the list (merge3 rule 5): one send.
		expect(host.sent.length).toBe(1);
		expect(host.schema?.statusConfig?.map((s) => s.id)).toEqual([
			"todo",
			"review",
			"done",
		]);
		expect(store().nodeIndex.get("A")?.status).toBe("review");
		expect(toasts()).toEqual([]);
	});

	it("skips an undo back to the removed status, so nothing the host refuses is made", async () => {
		const reviewing = make();
		(reviewing.nodes[0].children ?? [])[0].status = "review";
		sync.applyHello(snap(reviewing, 7));
		store().updateNodeStatus("A", "todo");
		await second();
		expect(host.revision).toBe(8);
		// Another tab removes the now unused `review`; this tab follows.
		host.revision = 9;
		sync.applySnapshot(
			snap(without(host.schema as RoadmapSchema, "review"), 9),
		);
		await second();
		expect(host.sent.length).toBe(1);
		// Undo would put the node on `review`, which the list no longer has.
		expect(store().undo()).toBeNull();
		await second();
		expect(store().nodeIndex.get("A")?.status).toBe("todo");
		expect(host.sent.length).toBe(1);
		expect(toasts()).toHaveLength(1);
		expect(toasts()[0].detail).toContain("Undo skipped a step");
		expect(toasts()[0].detail).toContain('"review"');
		expect(sync.base()).toEqual({ docKey: FILE, revision: 9 });
		// What the tab holds is a roadmap the schema takes, and it can be saved:
		// nothing of the tab's is unsent.
		expect(RoadmapSchemaSchema.safeParse(store().schema).success).toBe(true);
		await expect(sync.flush()).resolves.toBe(true);
		const write = vi.fn(async () => ({ ok: true }));
		window.dispatchEvent(new Event("roadraven:trigger-save"));
		await expect(sync.gate("saveFile", {}, write)).resolves.toEqual({
			ok: true,
		});
		expect(write).toHaveBeenCalledTimes(1);
		// A later edit that has nothing to do with it syncs as usual.
		store().renameNode("A", "After the undo");
		await second();
		expect(host.sent.length).toBe(2);
		expect(host.schema?.nodes[0].children?.[0]).toMatchObject({
			title: "After the undo",
			status: "todo",
		});
		expect(sync.base()).toEqual({ docKey: FILE, revision: 10 });
	});
});

describe("a document of the tab's own that the host will not start", () => {
	it("asks the host once and tells the user", async () => {
		host.adopts = () => {
			throw new HostError(
				"The open roadmap could not be saved, so it stays open.",
			);
		};
		sync.applyHello(snap(make(), 7));
		// A bundled sample, opened in the tab: no file, not the host's document.
		store().loadSchema({ ...make(), title: "Sample" }, null);
		await second();
		expect(host.adoptions).toBe(1);
		expect(store().schema?.title).toBe("Sample");
		expect(toasts()).toHaveLength(1);
		expect(toasts()[0].detail).toContain("could not be saved");
	});
});
