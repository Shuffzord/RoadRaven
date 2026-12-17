import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import { serializeSubtree } from "../../../src/mainview/store/clipboard";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

// A subtree copied from another roadmap carries that roadmap's statuses. The
// open roadmap must still save after it is pasted.
const store = () => useRoadmapStore.getState();

function makeSchema(
	statusConfig?: RoadmapSchema["statusConfig"],
): RoadmapSchema {
	return {
		version: "1.0",
		title: "Paste target",
		...(statusConfig ? { statusConfig } : {}),
		nodes: [
			{
				id: "root",
				title: "Root",
				status: "not-started",
				children: [{ id: "a", title: "A", status: "not-started" }],
			},
		],
	};
}

// Copied from a new roadmap (five default statuses) plus a custom status.
const foreignSubtree: RoadmapNode = {
	id: "src",
	title: "Copied",
	status: "building",
	children: [
		{
			id: "src-child",
			title: "Copied child",
			status: "qa-custom",
			children: [{ id: "src-grand", title: "Grandchild", status: "blocked" }],
		},
	],
};

const clipboardMock = { text: "" };

beforeEach(() => {
	clipboardMock.text = serializeSubtree(foreignSubtree);
	vi.stubGlobal("navigator", {
		clipboard: {
			writeText: vi.fn(async (t: string) => {
				clipboardMock.text = t;
			}),
			readText: vi.fn(async () => clipboardMock.text),
		},
	});
	useHistoryStore.getState().clear();
});

afterEach(() => {
	resetStore();
	useHistoryStore.getState().clear();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const saveIssues = () =>
	RoadmapSchemaSchema.safeParse(store().schema).error?.issues.map(
		(i) => i.message,
	) ?? [];

describe("pasteFromClipboard keeps the open roadmap saveable", () => {
	it("a roadmap without statusConfig still validates after a foreign paste", async () => {
		store().loadSchema(makeSchema(), "/tmp/paste.json");
		const id = await store().pasteFromClipboard("root");
		expect(id).toBeTruthy();
		expect(saveIssues()).toEqual([]);
	});

	it("unknown statuses become the default open status, known ones stay, at every depth", async () => {
		store().loadSchema(makeSchema(), "/tmp/paste.json");
		const id = (await store().pasteFromClipboard("root")) as string;
		const pasted = store().nodeIndex.get(id);
		expect(pasted?.status).toBe("not-started");
		expect(pasted?.children?.[0].status).toBe("not-started");
		expect(pasted?.children?.[0].children?.[0].status).toBe("blocked");
	});

	it("a roadmap with its own list maps to its first open status", async () => {
		store().loadSchema(
			makeSchema([
				{ id: "todo", label: "To do", category: "open" },
				{ id: "qa-custom", label: "QA", category: "active" },
				{ id: "done", label: "Done", category: "done" },
			]),
			"/tmp/paste.json",
		);
		const id = (await store().pasteFromClipboard("root")) as string;
		const pasted = store().nodeIndex.get(id);
		expect(pasted?.status).toBe("todo");
		expect(pasted?.children?.[0].status).toBe("qa-custom");
		expect(saveIssues()).toEqual([]);
	});

	it("undo removes the pasted subtree and redo brings back the mapped one", async () => {
		store().loadSchema(makeSchema(), "/tmp/paste.json");
		const id = (await store().pasteFromClipboard("root")) as string;
		const after = structuredClone(store().schema?.nodes);

		store().undo();
		expect(store().nodeIndex.get(id)).toBeUndefined();
		expect(store().schema?.nodes[0].children?.map((c) => c.id)).toEqual(["a"]);

		store().redo();
		expect(store().schema?.nodes).toEqual(after);
		expect(store().nodeIndex.get(id)?.status).toBe("not-started");
		expect(saveIssues()).toEqual([]);
	});
});
