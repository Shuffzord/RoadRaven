/** @vitest-environment jsdom */
// Browser mode: the host holds an untitled roadmap with work in it that is in
// no file (an agent made it). A tab without edits of its own used to count it
// as saved: New or Close went ahead without a question and the work was gone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import {
	type DocSnapshot,
	UNSAVED_WORK,
} from "../../../../../shared/browserProtocol";

vi.mock("../../../src/mainview/rpc", () => ({
	electroview: { rpc: { request: {} } },
}));

import {
	createDocSync,
	type DocSync,
} from "../../../src/mainview/browser/docSync";
import { HostError } from "../../../src/mainview/browser/hostLink";
import { useReplaceStore } from "../../../src/mainview/browser/replaceStore";
import { ensureSafeToDiscard } from "../../../src/mainview/hooks/useFileActions";
import {
	hasUnsavedEdits,
	useRoadmapStore,
} from "../../../src/mainview/store/roadmapStore";
import { useToastStore } from "../../../src/mainview/store/toastStore";
import { resetStore } from "../../helpers/resetStore";

function plan(...children: string[]): RoadmapSchema {
	return {
		version: "1.0",
		title: "Agent plan",
		nodes: [
			{
				id: "R",
				title: "Root",
				status: "not-started",
				children: children.map((id) => ({
					id,
					title: id,
					status: "not-started",
				})),
			},
		],
	};
}

/** The host's untitled roadmap at `revision`. */
function untitled(
	schema: RoadmapSchema,
	revision: number,
	unsaved: boolean,
): DocSnapshot {
	return {
		docKey: `untitled:${schema.nodes[0].id}`,
		revision,
		schema,
		filePath: null,
		isUntitled: true,
		unsaved,
		linkedFiles: [],
		liveEventMeta: {},
	};
}

type Call = { method: string; params: unknown };

function fakeLink() {
	const calls: Call[] = [];
	return {
		calls,
		answer: (_method: string, _params: unknown): unknown => {
			throw new Error("unscripted");
		},
		isOpen: () => true,
		request(method: string, params: unknown) {
			calls.push({ method, params: structuredClone(params) });
			return Promise.resolve().then(() => this.answer(method, params));
		},
	};
}

const store = () => useRoadmapStore.getState();
const toasts = () => useToastStore.getState().toasts;
const wait = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);

/** ensureSafeToDiscard, and whether it put the question to the user. */
async function guard() {
	const safe = ensureSafeToDiscard();
	await wait(0);
	const asked = store().pendingDiscard;
	return {
		asked: asked !== null,
		answer: async (choice: "discard" | "cancel") => {
			asked?.resolve(choice);
			return safe;
		},
		safe,
	};
}

let link: ReturnType<typeof fakeLink>;
let sync: DocSync;
let stop: () => void;

beforeEach(() => {
	vi.useFakeTimers();
	resetStore();
	useToastStore.setState({ toasts: [] });
	useReplaceStore.setState({ pending: null });
	link = fakeLink();
	sync = createDocSync(link, { flushWaitMs: 2000 });
	stop = sync.start();
});

afterEach(() => {
	stop();
	vi.useRealTimers();
	resetStore();
	useToastStore.setState({ toasts: [] });
});

describe("an untitled roadmap with the host's unsaved work", () => {
	it("makes a tab that just connected ask before it is replaced", async () => {
		sync.applyHello(untitled(plan("A"), 7, true));
		const { asked, answer } = await guard();
		expect(asked).toBe(true);
		await expect(answer("cancel")).resolves.toBe(false);
		// The question is about the host's work: the tab has no edit of its own,
		// so its autosave has nothing to ask a file name for.
		expect(hasUnsavedEdits(store())).toBe(false);
	});

	it("makes a tab that was attached ask once the agent's edit arrives", async () => {
		sync.applyHello(untitled(plan(), 7, false));
		await expect(ensureSafeToDiscard()).resolves.toBe(true);
		expect(store().pendingDiscard).toBeNull();
		// The agent adds a node; the tab is sent the roadmap, marked unsaved.
		sync.applySnapshot(untitled(plan("A"), 8, true));
		const { asked, answer } = await guard();
		expect(asked).toBe(true);
		await expect(answer("cancel")).resolves.toBe(false);
	});

	it("asks no more once the roadmap is in a file", async () => {
		sync.applyHello(untitled(plan("A"), 7, true));
		sync.applySnapshot({
			...untitled(plan("A"), 8, false),
			docKey: "/work/plan.json",
			filePath: "/work/plan.json",
			isUntitled: false,
		});
		await expect(ensureSafeToDiscard()).resolves.toBe(true);
		expect(store().pendingDiscard).toBeNull();
	});

	it("sends the discard for the revision the user was asked about, once", async () => {
		sync.applyHello(untitled(plan("A"), 7, true));
		const { answer } = await guard();
		// The agent writes on while the question is open.
		sync.applySnapshot(untitled(plan("A", "B"), 8, true));
		await expect(answer("discard")).resolves.toBe(true);
		const forward = vi.fn(async (_params?: unknown) => ({
			data: plan(),
			filePath: null,
			_sync: { docKey: "untitled:R", revision: 9 },
		}));
		const fresh = (await sync.gate("newFile", {}, forward)) as {
			data: RoadmapSchema;
		};
		expect(forward).toHaveBeenLastCalledWith({ _discard: { revision: 7 } });
		// File > New applies the answer; the new roadmap has nothing unsaved.
		store().loadSchema(fresh.data, null);
		useRoadmapStore.setState({ isUntitled: true });
		expect(store().hostUnsaved).toBe(false);
		await sync.gate("closeFile", {}, forward);
		expect(forward).toHaveBeenLastCalledWith({});
	});

	it("covers the tab's own edit that the host took while the user was asked", async () => {
		link.answer = () => ({ ok: true, revision: 8 });
		sync.applyHello(untitled(plan("A"), 7, false));
		store().renameNode("A", "Mine");
		// Asked at once, before the edit went out; it is taken meanwhile.
		const { asked, answer } = await guard();
		expect(asked).toBe(true);
		await wait();
		expect(sync.base().revision).toBe(8);
		await expect(answer("discard")).resolves.toBe(true);
		const forward = vi.fn(async (_params?: unknown) => ({
			ok: true,
			_sync: { docKey: "none", revision: 9 },
		}));
		await sync.gate("closeFile", {}, forward);
		expect(forward).toHaveBeenCalledWith({ _discard: { revision: 8 } });
	});

	it("sends no discard when the user was not asked", async () => {
		sync.applyHello(untitled(plan(), 7, false));
		const forward = vi.fn(async (_params?: unknown) => ({
			ok: true,
			_sync: { docKey: "none", revision: 8 },
		}));
		await sync.gate("closeFile", {}, forward);
		expect(forward).toHaveBeenCalledWith({});
	});

	it("sends the discard with a sample the user opened instead", async () => {
		link.answer = (method) => {
			if (method !== "newFile") return { ok: true, revision: 9 };
			return {
				data: plan(),
				filePath: null,
				_sync: { docKey: "untitled:R", revision: 8 },
			};
		};
		sync.applyHello(untitled(plan("A"), 7, true));
		const { answer } = await guard();
		await answer("discard");
		// openSample: the tab loads it by itself, then the host is asked to
		// start a roadmap for it.
		store().loadSchema(
			{
				version: "1.0",
				title: "Sample",
				nodes: [{ id: "S", title: "Sample root", status: "not-started" }],
			},
			null,
		);
		useRoadmapStore.setState({ isUntitled: true });
		await wait();
		// Another roadmap, not an edit of the agent's: the host starts a new
		// one for it, and that request carries the user's word.
		expect(link.calls.map((c) => c.method)).toEqual([
			"newFile",
			"browser.docSync",
		]);
		expect(link.calls[0].params).toEqual({ _discard: { revision: 7 } });
		expect(store().schema?.title).toBe("Sample");
		expect(store().hostUnsaved).toBe(false);
	});
});

describe("a roadmap of the tab's own against the host's unsaved work", () => {
	const SAMPLE: RoadmapSchema = {
		version: "1.0",
		title: "Sample",
		nodes: [{ id: "S", title: "Sample root", status: "not-started" }],
	};

	/** The user discards at revision 7 and opens a sample; the agent has
	 *  written once more, so the host refuses to start a roadmap for it. */
	async function sampleAgainstNewerWork(): Promise<void> {
		const newer = untitled(plan("A", "B"), 8, true);
		let hostRevision = 8;
		link.answer = (method, params) => {
			if (method === "browser.hello") return { snapshot: newer };
			if (method === "browser.docSync") {
				return { ok: true, revision: ++hostRevision };
			}
			const discard = (params as { _discard?: { revision: number } })._discard;
			if (discard?.revision !== hostRevision) {
				throw new HostError("It changed, so it stays open.", UNSAVED_WORK);
			}
			return {
				data: plan(),
				filePath: null,
				_sync: { docKey: "untitled:R", revision: ++hostRevision },
			};
		};
		sync.applyHello(untitled(plan("A"), 7, true));
		const { answer } = await guard();
		await answer("discard");
		store().loadSchema(structuredClone(SAMPLE), null);
		useRoadmapStore.setState({ isUntitled: true });
		await wait();
	}

	const question = () => useReplaceStore.getState().pending;

	it("asks which to keep, and takes the host's roadmap as it is now", async () => {
		await sampleAgainstNewerWork();
		expect(link.calls.map((c) => c.method)).toEqual([
			"newFile",
			"browser.hello",
		]);
		expect(question()).toMatchObject({ hostHasDocument: true });
		expect(toasts()).toEqual([]);
		question()?.resolve("host");
		await wait();
		expect(store().schema).toEqual(plan("A", "B"));
		expect(store().hostUnsaved).toBe(true);
		expect(link.calls).toHaveLength(2);
	});

	it("sends it with the user's word for that state when they keep theirs", async () => {
		await sampleAgainstNewerWork();
		question()?.resolve("mine");
		await wait();
		expect(link.calls.slice(2)).toMatchObject([
			{ method: "newFile", params: { _discard: { revision: 8 } } },
			{ method: "browser.docSync" },
		]);
		expect(store().schema?.title).toBe("Sample");
		expect(question()).toBeNull();
	});
});

describe("the host keeps the roadmap", () => {
	const refusal = () =>
		new HostError(
			"The roadmap changed after you chose to discard it, so it stays open. Look again.",
			UNSAVED_WORK,
		);

	it("answers New with the roadmap that stays, and tells the user to look again", async () => {
		sync.applyHello(untitled(plan("A"), 7, true));
		const result = (await sync.gate("newFile", {}, async () => {
			throw refusal();
		})) as { data: RoadmapSchema; filePath: null };
		// What File > New does with the answer: it stays on the agent's work.
		expect(result.filePath).toBeNull();
		expect(result.data).toEqual(store().schema);
		expect(toasts()).toHaveLength(1);
		expect(toasts()[0].detail).toContain("Look again");
		// The roadmap is still marked unsaved: the next try asks.
		const { asked, answer } = await guard();
		expect(asked).toBe(true);
		await answer("cancel");
	});

	it("fails Close with the notice; any other failure is passed on untouched", async () => {
		sync.applyHello(untitled(plan("A"), 7, true));
		await expect(
			sync.gate("closeFile", {}, async () => {
				throw refusal();
			}),
		).rejects.toThrow("stays open");
		expect(toasts()).toHaveLength(1);
		await expect(
			sync.gate("newFile", {}, async () => {
				throw new HostError("The document host is not loaded.");
			}),
		).rejects.toThrow("not loaded");
		expect(toasts()).toHaveLength(1);
	});
});
