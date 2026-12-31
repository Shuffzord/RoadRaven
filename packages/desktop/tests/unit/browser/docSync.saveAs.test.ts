/** @vitest-environment jsdom */
// Browser mode: Save As from a tab that holds an edit the host has not
// acknowledged (the link is down, the edit is unsent). The host takes a
// save's content only from a connection that has shown it holds the host's
// current revision, so a Save As that went out anyway was written from the
// host's older copy and reported as saved.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sameContent } from "../../../../../packages/core/src/equality";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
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
import { useToastStore } from "../../../src/mainview/store/toastStore";
import { resetStore } from "../../helpers/resetStore";

const FILE = "/work/plan.json";
const COPY = "/work/copy.json";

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

type SaveAsParams = { schema: RoadmapSchema };
type SaveAsAnswer = {
	filePath: string | null;
	_sync?: { docKey: string; revision: number };
};

/**
 * The host as a tab meets it: its document, the file a Save As wrote, and
 * the revision this connection has shown it holds (documentHost.ts
 * adoptFromSave: a save's content is taken only from such a tab).
 */
function fakeHost() {
	const waiting: Array<() => void> = [];
	const host = {
		open: true,
		revision: 7,
		proven: -1,
		schema: make(),
		docKey: FILE,
		/** What Save As wrote, by path. */
		files: {} as Record<string, RoadmapSchema>,
		synced: 0,
		isOpen: () => host.open,
		request(method: string, params: unknown) {
			return Promise.resolve().then(() => {
				if (method !== "browser.docSync") {
					throw new Error(`unscripted ${method}`);
				}
				const edit = structuredClone(params) as {
					baseRevision: number;
					schema: RoadmapSchema;
				};
				host.synced++;
				host.proven = Math.max(host.proven, edit.baseRevision);
				if (edit.baseRevision !== host.revision) {
					return { ok: false, reason: "stale" };
				}
				host.schema = edit.schema;
				host.proven = ++host.revision;
				return { ok: true, revision: host.revision };
			});
		},
		snapshot(): DocSnapshot {
			return {
				docKey: host.docKey,
				revision: host.revision,
				schema: structuredClone(host.schema),
				filePath: host.docKey,
				isUntitled: false,
				unsaved: false,
				linkedFiles: [],
				liveEventMeta: {},
			};
		},
		/** saveFileAs as hostLink forwards it: at once on an open link, else
		 *  queued until the next connection. The frame is fixed when asked. */
		saveAs(params: unknown): Promise<SaveAsAnswer> {
			const sent = structuredClone(params) as SaveAsParams;
			const write = (): SaveAsAnswer => {
				const taken =
					host.proven === host.revision &&
					!sameContent(sent.schema, host.schema);
				if (taken) {
					host.schema = sent.schema;
					host.revision++;
				}
				host.files[COPY] = structuredClone(host.schema);
				host.docKey = COPY;
				return {
					filePath: COPY,
					_sync: { docKey: COPY, revision: host.revision },
				};
			};
			if (host.open) return Promise.resolve().then(write);
			return new Promise((resolve) => {
				waiting.push(() => resolve(write()));
			});
		},
		/** A new connection: it has shown nothing yet, and what waited goes out
		 *  after the hello. */
		reconnect(sync: DocSync): void {
			host.open = true;
			host.proven = -1;
			sync.applyHello(host.snapshot());
			for (const send of waiting.splice(0)) send();
		},
	};
	return host;
}

const store = () => useRoadmapStore.getState();
const toasts = () => useToastStore.getState().toasts;
const wait = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
const notesOf = (schema: RoadmapSchema | null | undefined) =>
	schema?.nodes[0].children?.[0].notes;

let host: ReturnType<typeof fakeHost>;
let sync: DocSync;
let stop: () => void;
let forward: ReturnType<typeof vi.fn<(params?: unknown) => Promise<unknown>>>;

/** Save As the way useFileActions.saveAsSerialized runs it through the gate. */
async function saveAs(): Promise<SaveAsAnswer> {
	const state = store();
	const { dataKey, statusTick } = state;
	const result = (await sync.gate(
		"saveFileAs",
		{ schema: state.schema, defaultPath: "/work", defaultName: "plan.json" },
		forward,
	)) as SaveAsAnswer;
	if (!result?.filePath) return result;
	useRoadmapStore.setState({
		filePath: result.filePath,
		isUntitled: false,
		saveState: "saved",
		lastSavedDataKey: dataKey,
		lastSavedStatusTick: statusTick,
		linkedFiles: [],
	});
	return result;
}

beforeEach(() => {
	vi.useFakeTimers();
	resetStore();
	useHistoryStore.getState().clear();
	useToastStore.setState({ toasts: [] });
	host = fakeHost();
	forward = vi.fn((params?: unknown) => host.saveAs(params));
	sync = createDocSync(host, { flushWaitMs: 2000 });
	stop = sync.start();
	sync.applyHello(host.snapshot());
});

afterEach(() => {
	stop();
	vi.useRealTimers();
	resetStore();
	useToastStore.setState({ toasts: [] });
});

describe("Save As with an edit the host has not acknowledged", () => {
	it("is not forwarded while the link is down, and the tab stays dirty", async () => {
		host.open = false;
		store().updateNodeNotes("A", "typed offline");
		await wait();
		const saving = saveAs();
		await wait();
		expect(forward).not.toHaveBeenCalled();
		await expect(saving).resolves.toEqual({ filePath: null });
		expect(notesOf(store().schema)).toBe("typed offline");
		expect(hasUnsavedEdits(store())).toBe(true);
		expect(store().filePath).toBe(FILE);
		expect(toasts()).toHaveLength(1);
		expect(toasts()[0]).toMatchObject({ type: "file_error" });
		expect(toasts()[0].detail).toContain("Save As");
		expect(toasts()[0].detail).toContain("not received this tab's edits");
	});

	it("leaves the note in the tab and out of no file after the reconnect", async () => {
		host.open = false;
		store().updateNodeNotes("A", "typed offline");
		await wait();
		void saveAs();
		await wait();
		host.reconnect(sync);
		await wait();
		// The note is still the tab's, and still counts as unsaved.
		expect(notesOf(store().schema)).toBe("typed offline");
		expect(hasUnsavedEdits(store())).toBe(true);
		// Nothing was written from the host's older copy and called saved.
		expect(host.files).toEqual({});
		// The edit reached the host on the new connection, as an edit.
		expect(notesOf(host.schema)).toBe("typed offline");
		// Asked again now, Save As writes the note, and the tab is clean.
		await expect(saveAs()).resolves.toMatchObject({ filePath: COPY });
		expect(forward).toHaveBeenCalledTimes(1);
		expect(notesOf(host.files[COPY])).toBe("typed offline");
		expect(hasUnsavedEdits(store())).toBe(false);
		// The host's next state finds nothing to take away.
		sync.applySnapshot(host.snapshot());
		await wait();
		expect(notesOf(store().schema)).toBe("typed offline");
		expect(sync.base()).toEqual({ docKey: COPY, revision: host.revision });
	});

	it("still goes out for a tab with nothing unsent, also while the link is down", async () => {
		host.open = false;
		const saving = saveAs();
		await wait();
		expect(forward).toHaveBeenCalledTimes(1);
		host.reconnect(sync);
		await expect(saving).resolves.toMatchObject({ filePath: COPY });
		expect(toasts()).toEqual([]);
	});

	it("does not count an edit made while the dialog was open as saved", async () => {
		let answer: (value: SaveAsAnswer) => void = () => undefined;
		forward.mockImplementation(
			() =>
				new Promise<SaveAsAnswer>((resolve) => {
					answer = resolve;
				}),
		);
		const saving = saveAs();
		await wait();
		// The path dialog is open; the user types a note meanwhile.
		store().updateNodeNotes("A", "typed during the dialog");
		answer({ filePath: COPY, _sync: { docKey: COPY, revision: 7 } });
		await saving;
		host.docKey = COPY;
		await wait();
		// It was not in what Save As sent, so it still has to go to the host.
		expect(host.synced).toBe(1);
		expect(notesOf(host.schema)).toBe("typed during the dialog");
		expect(hasUnsavedEdits(store())).toBe(true);
	});
});

describe("leaving a document whose edit cannot reach the host", () => {
	it("still goes ahead: the caller's guard has saved or discarded the edit", async () => {
		host.open = false;
		store().updateNodeNotes("A", "typed offline");
		await wait();
		// ensureSafeToDiscard ran before this call; "Discard" was the answer.
		const leave = vi.fn(async () => ({
			ok: true,
			_sync: { docKey: "none", revision: 8 },
		}));
		await sync.gate("closeFile", {}, leave);
		expect(leave).toHaveBeenCalledTimes(1);
	});
});
