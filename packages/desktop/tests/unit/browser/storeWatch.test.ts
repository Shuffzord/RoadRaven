// Browser mode: docSync's own store writes are not the user's edits.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { createStoreWatch } from "../../../src/mainview/browser/storeWatch";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const PLAN: RoadmapSchema = {
	version: "1.0",
	title: "Plan",
	nodes: [{ id: "R", title: "Root", status: "not-started" }],
};

const store = () => useRoadmapStore.getState();

beforeEach(() => {
	resetStore();
	useHistoryStore.getState().clear();
	store().loadSchema(structuredClone(PLAN), "/work/plan.json");
});

afterEach(resetStore);

describe("store watch", () => {
	it("reports a change of the document, not of anything else in the store", () => {
		const onEdit = vi.fn();
		const stop = createStoreWatch().watch(onEdit);
		store().setSelectedNode("R");
		expect(onEdit).not.toHaveBeenCalled();
		store().renameNode("R", "Renamed");
		expect(onEdit).toHaveBeenCalledTimes(1);
		stop();
		store().renameNode("R", "Again");
		expect(onEdit).toHaveBeenCalledTimes(1);
	});

	it("keeps its own writes out of the report and out of the undo ring", () => {
		const onEdit = vi.fn();
		const tab = createStoreWatch();
		const stop = tab.watch(onEdit);
		tab.write(() => store().renameNode("R", "From the host"));
		tab.patch({ filePath: "/work/moved.json" });
		expect(store().schema?.nodes[0].title).toBe("From the host");
		expect(onEdit).not.toHaveBeenCalled();
		expect(useHistoryStore.getState().past).toEqual([]);
		// The next change by the user is one again.
		store().renameNode("R", "Mine");
		expect(onEdit).toHaveBeenCalledTimes(1);
		stop();
	});
});
