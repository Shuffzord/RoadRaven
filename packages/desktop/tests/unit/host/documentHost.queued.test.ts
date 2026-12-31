// Browser-mode host: a tab's New, Open, Close or own document whose turn in
// the file-operation queue comes after the roadmap has changed. What was
// checked on arrival is checked again in the queue (documentHost.ts
// whenRoadmapMayGo); these pin that second look, with the queue held by an
// operation the test controls.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";

const request = vi.hoisted(() => ({
	saveFile: vi.fn(),
	newFile: vi.fn(),
	closeFile: vi.fn(),
	loadFile: vi.fn(),
}));

vi.mock("electrobun/view", () => ({
	Electroview: class {
		static defineRPC = () => ({});
		rpc = { request };
	},
}));

import {
	closeForTab,
	installWindowGlobal,
	newForTab,
	openForTab,
	syncFromTab,
} from "../../../src/host/documentHost";
import { serializeFileOperation } from "../../../src/mainview/fileOperationQueue";
import { startAutosave } from "../../../src/mainview/hooks/useAutosave";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

// A file that exists: one that is gone is written again before it is left.
const DIR = mkdtempSync(join(tmpdir(), "rr-queued-"));
const FILE = join(DIR, "plan.json");
writeFileSync(FILE, "{}");
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

function plan(title = "Plan", rootId = "R"): RoadmapSchema {
	return {
		version: "1.0",
		title,
		nodes: [
			{
				id: rootId,
				title: "Root",
				status: "not-started",
				children: [{ id: "A", title: "Alpha", status: "not-started" }],
			},
		],
	};
}

const store = () => useRoadmapStore.getState();
const alpha = () => store().nodeIndex.get("A")?.title;

/** An untitled roadmap with an edit in it: work that is in no file. */
function untitledWithWork(): void {
	store().loadSchema(plan(), null);
	useRoadmapStore.setState({ isUntitled: true });
	store().renameNode("A", "Edited");
}

/** Occupies the file-operation queue, as an open Save As dialog does. */
function holdQueue(): () => void {
	let release = (): void => undefined;
	void serializeFileOperation(
		() =>
			new Promise<void>((resolve) => {
				release = resolve;
			}),
	);
	return () => release();
}

/**
 * Starts `replace` with the queue held, lets `meanwhile` happen while it
 * waits, then gives it its turn.
 */
async function afterWaiting<T>(
	replace: () => Promise<T>,
	meanwhile: () => void,
): Promise<T> {
	const release = holdQueue();
	const result = replace();
	// Past the arrival checks and into the queue.
	await new Promise((resolve) => setTimeout(resolve, 0));
	meanwhile();
	release();
	return result;
}

const writtenMeanwhile = (): void => store().renameNode("A", "Written since");

beforeEach(() => {
	resetStore();
	request.saveFile.mockReset().mockResolvedValue({ ok: true });
	request.newFile.mockReset().mockResolvedValue({ data: plan("New", "N") });
	request.closeFile.mockReset().mockResolvedValue({ ok: true });
	request.loadFile
		.mockReset()
		.mockResolvedValue({ data: plan("Other", "O"), errors: [] });
});

afterEach(resetStore);

describe("a discarded untitled roadmap that changed before the request's turn", () => {
	const discard = () => ({ revision: store().agentRevision });

	it("is kept by New, which says it changed", async () => {
		untitledWithWork();
		const consent = discard();
		await expect(
			afterWaiting(() => newForTab(consent), writtenMeanwhile),
		).rejects.toMatchObject({
			code: "unsaved_work",
			message: expect.stringContaining("changed after you chose to discard"),
		});
		expect(alpha()).toBe("Written since");
		// The main half was not told to drop the roadmap either.
		expect(request.newFile).not.toHaveBeenCalled();
	});

	it("is kept by Close", async () => {
		untitledWithWork();
		const consent = discard();
		await expect(
			afterWaiting(() => closeForTab(consent), writtenMeanwhile),
		).rejects.toMatchObject({ code: "unsaved_work" });
		expect(alpha()).toBe("Written since");
		expect(request.closeFile).not.toHaveBeenCalled();
	});

	it("is kept by Open, before the file is read", async () => {
		untitledWithWork();
		const consent = discard();
		const outcome = await afterWaiting(
			() => openForTab(join(DIR, "other.json"), consent),
			writtenMeanwhile,
		);
		expect(outcome).toMatchObject({
			ok: false,
			errors: [{ code: "unsaved_work" }],
		});
		expect(alpha()).toBe("Written since");
		expect(request.loadFile).not.toHaveBeenCalled();
	});

	it("goes when it is still the roadmap the tab discarded", async () => {
		untitledWithWork();
		const consent = discard();
		await afterWaiting(
			() => newForTab(consent),
			() => undefined,
		);
		expect(store().schema?.title).toBe("New");
	});
});

describe("a saved roadmap edited before the request's turn", () => {
	let stop: Array<() => void> = [];

	/** What reached the file, and what the main half was told after it. */
	const written = (): string[] =>
		request.saveFile.mock.calls.map(
			([{ schema }]) => schema.nodes[0].children[0].title,
		);
	const order = (call: { mock: { invocationCallOrder: number[] } }) =>
		call.mock.invocationCallOrder[0];

	beforeEach(() => {
		stop = [installWindowGlobal(), startAutosave()];
		store().loadSchema(plan(), FILE);
	});

	afterEach(() => {
		for (const undo of stop.reverse()) undo();
	});

	it("is written, then replaced by New", async () => {
		await afterWaiting(() => newForTab(), writtenMeanwhile);
		expect(written()).toEqual(["Written since"]);
		expect(order(request.saveFile)).toBeLessThan(order(request.newFile));
		expect(store().schema?.title).toBe("New");
	});

	it("is written, then closed by Close", async () => {
		await afterWaiting(() => closeForTab(), writtenMeanwhile);
		expect(written()).toEqual(["Written since"]);
		expect(order(request.saveFile)).toBeLessThan(order(request.closeFile));
		expect(store().schema).toBeNull();
	});

	it("is written, then replaced by Open", async () => {
		const outcome = await afterWaiting(
			() => openForTab(join(DIR, "other.json")),
			writtenMeanwhile,
		);
		expect(outcome).toMatchObject({ ok: true });
		expect(written()).toEqual(["Written since"]);
		expect(order(request.saveFile)).toBeLessThan(order(request.loadFile));
		expect(store().schema?.title).toBe("Other");
	});

	it("is written, then replaced by a tab's own document", async () => {
		const baseRevision = store().agentRevision;
		const outcome = await afterWaiting(
			async () =>
				syncFromTab({
					docKey: "untitled:S",
					baseRevision,
					schema: plan("Sample", "S"),
				}),
			writtenMeanwhile,
		);
		expect(outcome).toMatchObject({ ok: true });
		expect(written()).toEqual(["Written since"]);
		expect(store().schema?.title).toBe("Sample");
	});

	it("stays when the edit cannot be written", async () => {
		request.saveFile.mockResolvedValue({ ok: false, error: "disk full" });
		await expect(
			afterWaiting(() => closeForTab(), writtenMeanwhile),
		).rejects.toThrow("could not be saved");
		expect(store().filePath).toBe(FILE);
		expect(alpha()).toBe("Written since");
		expect(request.closeFile).not.toHaveBeenCalled();
	});

	it("stays when the queue is held and it is written to again, each time", async () => {
		// After every save something takes the queue again (a Save As dialog)
		// and an agent writes while it is held.
		let edits = 0;
		const unsubscribe = useRoadmapStore.subscribe((next, prev) => {
			if (prev.saveState !== "saving" || next.saveState !== "saved") return;
			const release = holdQueue();
			setTimeout(() => {
				store().renameNode("A", `Again ${++edits}`);
				release();
			}, 0);
		});
		const closing = afterWaiting(() => closeForTab(), writtenMeanwhile);
		await expect(closing).rejects.toThrow("kept changing");
		unsubscribe();
		expect(edits).toBe(2);
		expect(store().filePath).toBe(FILE);
		expect(alpha()).toBe("Again 2");
		expect(request.closeFile).not.toHaveBeenCalled();
	});

	it("is closed at once when nothing was written while the request waited", async () => {
		await afterWaiting(
			() => closeForTab(),
			() => undefined,
		);
		expect(store().schema).toBeNull();
		expect(request.saveFile).not.toHaveBeenCalled();
		expect(request.closeFile).toHaveBeenCalledTimes(1);
	});
});
