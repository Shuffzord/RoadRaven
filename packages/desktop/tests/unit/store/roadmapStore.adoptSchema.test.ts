// adoptSchema: a version of the open document that came from outside the
// store (browser mode: a tab's edit on the host, the host's state in a tab).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const OPEN: RoadmapSchema = {
	version: "1.0",
	title: "Plan",
	revision: 4,
	nodes: [
		{
			id: "R",
			title: "Root",
			status: "not-started",
			children: [
				{ id: "A", title: "Alpha task", status: "not-started" },
				{ id: "B", title: "Beta task", status: "not-started" },
			],
		},
	],
};

/** The same roadmap without B, under another title and revision. */
const OUTSIDE: RoadmapSchema = {
	version: "1.0",
	title: "Plan, renamed",
	revision: 9,
	nodes: [
		{
			id: "R",
			title: "Root",
			status: "not-started",
			children: [{ id: "A", title: "Alpha task", status: "not-started" }],
		},
	],
};

const store = () => useRoadmapStore.getState();

beforeEach(() => {
	resetStore();
	useHistoryStore.getState().clear();
	store().loadSchema(structuredClone(OPEN), "/work/plan.json");
});

afterEach(resetStore);

describe("adoptSchema", () => {
	it("takes the schema as given and rebuilds what a new tree replaces", () => {
		const before = store();
		store().adoptSchema(OUTSIDE);
		const after = store();
		expect(after.schema).toBe(OUTSIDE);
		expect(after.dataKey).toBe(String(Number(before.dataKey) + 1));
		expect([...after.nodeIndex.keys()]).toEqual(["R", "A"]);
		expect(after.nodeIndex.get("A")).toBe(OUTSIDE.nodes[0].children?.[0]);
		expect(after.treeData?.children?.map((c) => c.name)).toEqual([
			"Alpha task",
		]);
	});

	it("leaves revisions, selection, the file and the undo ring to the caller", () => {
		store().setSelectedNode("B");
		const before = store();
		store().adoptSchema(OUTSIDE);
		const after = store();
		expect(after.agentRevision).toBe(before.agentRevision);
		expect(after.statusTick).toBe(before.statusTick);
		expect(after.selectedNodeId).toBe("B");
		expect(after.filePath).toBe("/work/plan.json");
		expect(after.lastSavedDataKey).toBe(before.lastSavedDataKey);
		expect(useHistoryStore.getState().past).toEqual([]);
	});

	it("sets the caller's fields in the same notification, from the new tree", () => {
		const seen = vi.fn();
		const off = useRoadmapStore.subscribe(seen);
		store().adoptSchema(OUTSIDE, (tree) => ({
			agentRevision: 12,
			lastSavedDataKey: tree.dataKey,
			selectedNodeId: tree.nodeIndex.has("B") ? "B" : "R",
		}));
		off();
		expect(seen).toHaveBeenCalledTimes(1);
		expect(store()).toMatchObject({
			agentRevision: 12,
			lastSavedDataKey: store().dataKey,
			selectedNodeId: "R",
		});
	});

	it("recomputes an active search like the store's own structural edits", () => {
		store().setSearchQuery("task");
		store().stepSearchMatch(1);
		expect(store().searchMatchIds).toEqual(["A", "B"]);
		expect(store().searchCurrentIndex).toBe(1);
		store().adoptSchema(OUTSIDE);
		// B is gone: the matches follow, and the index is back in range.
		expect(store().searchMatchIds).toEqual(["A"]);
		expect(store().searchCurrentIndex).toBe(0);
	});
});
