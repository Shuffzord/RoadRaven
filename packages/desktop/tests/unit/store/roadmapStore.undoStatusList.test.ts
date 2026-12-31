// Undo / redo after the roadmap's status list changed under the history
// (browser mode: another tab removed a status this tab's history still
// names). A step that would bring such a status back is stale: it would make
// a roadmap that cannot be saved.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { useToastStore } from "../../../src/mainview/store/toastStore";
import { resetStore } from "../../helpers/resetStore";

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
			children: [
				{ id: "A", title: "Alpha", status: "review" },
				{ id: "B", title: "Beta", status: "todo" },
			],
		},
	],
});

const store = () => useRoadmapStore.getState();
const toasts = () => useToastStore.getState().toasts;
const statusOf = (id: string) => store().nodeIndex.get(id)?.status;

/** The list loses `id` the way a version from outside the store brings it:
 *  no node carries it at that moment, and the history is left alone. */
function removeStatusFromOutside(id: string): void {
	const schema = structuredClone(store().schema) as RoadmapSchema;
	schema.statusConfig = schema.statusConfig?.filter((s) => s.id !== id);
	expect(RoadmapSchemaSchema.safeParse(schema).success).toBe(true);
	store().adoptSchema(schema);
}

beforeEach(() => {
	resetStore();
	useHistoryStore.getState().clear();
	useToastStore.setState({ toasts: [] });
	store().loadSchema(make(), "/work/plan.json");
});

afterEach(() => {
	resetStore();
	useToastStore.setState({ toasts: [] });
});

describe("undo after the status list lost a status", () => {
	it("skips the step back onto the removed status and says so once", () => {
		store().updateNodeStatus("A", "todo");
		removeStatusFromOutside("review");
		expect(store().undo()).toBeNull();
		expect(statusOf("A")).toBe("todo");
		expect(RoadmapSchemaSchema.safeParse(store().schema).success).toBe(true);
		// Dropped like any stale step: neither undo nor redo offers it again.
		expect(useHistoryStore.getState()).toMatchObject({ past: [], future: [] });
		expect(toasts()).toHaveLength(1);
		expect(toasts()[0]).toMatchObject({ type: "file_info", count: 1 });
		expect(toasts()[0].detail).toContain('"review"');
		expect(toasts()[0].detail).toContain("Undo");
	});

	it("goes on to the step before it", () => {
		store().renameNode("B", "Renamed");
		store().updateNodeStatus("A", "todo");
		removeStatusFromOutside("review");
		expect(store().undo()).toBe("B");
		expect(store().nodeIndex.get("B")?.title).toBe("Beta");
		expect(statusOf("A")).toBe("todo");
		expect(toasts()).toHaveLength(1);
	});

	it("does not put back a deleted subtree that carries the removed status", () => {
		store().deleteNode("A");
		removeStatusFromOutside("review");
		expect(store().undo()).toBeNull();
		expect(store().nodeIndex.has("A")).toBe(false);
		expect(toasts()[0].detail).toContain('"review"');
	});

	it("skips a redo onto the removed status the same way", () => {
		store().updateNodeStatus("A", "todo");
		useHistoryStore.getState().clear();
		store().updateNodeStatus("B", "review");
		store().undo();
		removeStatusFromOutside("review");
		expect(store().redo()).toBeNull();
		expect(statusOf("B")).toBe("todo");
		expect(useHistoryStore.getState()).toMatchObject({ past: [], future: [] });
		expect(toasts()[0].detail).toContain("Redo");
	});

	it("still steps back onto a status the list has, and onto a built-in one it does not list", () => {
		store().updateNodeStatus("A", "done");
		expect(store().undo()).toBe("A");
		expect(statusOf("A")).toBe("review");
		// `blocked` is one of the built-in four: known without being listed.
		useRoadmapStore.setState((s) => {
			const node = s.nodeIndex.get("B");
			if (node) node.status = "blocked";
			return { statusTick: s.statusTick + 1 };
		});
		store().updateNodeStatus("B", "done");
		expect(store().undo()).toBe("B");
		expect(statusOf("B")).toBe("blocked");
		expect(toasts()).toEqual([]);
	});
});
