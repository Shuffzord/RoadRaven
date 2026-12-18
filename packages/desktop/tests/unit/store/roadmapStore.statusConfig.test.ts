import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../../packages/core/src/statusCategory";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import {
	hasUnsavedEdits,
	useRoadmapStore,
} from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

// st-editor: setStatusConfig, the store action behind the status list
// window's Save. It does not validate (parseStatusListText did).

function makeSchema(): RoadmapSchema {
	return {
		version: "1.0",
		title: "Statuses",
		statusConfig: NEW_ROADMAP_STATUS_CONFIG.map((e) => ({ ...e })),
		nodes: [
			{
				id: "root",
				title: "Root",
				status: "not-started",
				children: [{ id: "a", title: "A", status: "building" }],
			},
		],
	};
}

const store = () => useRoadmapStore.getState();
const PARKED_LIST = [
	{ id: "not-started", label: "Not Started", category: "open" as const },
	{ id: "building", label: "Building", category: "active" as const },
	{ id: "parked", label: "Parked", category: "waiting" as const },
];

beforeEach(() => {
	store().loadSchema(makeSchema(), "/tmp/statuses.json");
});

afterEach(() => {
	resetStore();
	useHistoryStore.getState().clear();
});

describe("setStatusConfig", () => {
	it("sets the roadmap's status list", () => {
		store().setStatusConfig(PARKED_LIST);
		expect(store().schema?.statusConfig).toEqual(PARKED_LIST);
	});

	it("removes the key for an empty list, so the roadmap is back on the built-in four", () => {
		store().setStatusConfig([]);
		expect(store().schema).not.toHaveProperty("statusConfig");
	});

	it("gives the in-place edit's autosave signal: statusTick and revision bump, no dataKey bump", () => {
		const before = store();
		store().setStatusConfig(PARKED_LIST);
		const after = store();
		expect(after.dataKey).toBe(before.dataKey);
		expect(after.statusTick).toBe(before.statusTick + 1);
		expect(after.schema?.revision).toBe((before.schema?.revision ?? 0) + 1);
		expect(after.agentRevision).toBe(before.agentRevision + 1);
		expect(after.schema).not.toBe(before.schema);
		expect(hasUnsavedEdits(after)).toBe(true);
	});

	it("clears undo history, records nothing, and an undo afterwards changes nothing", () => {
		store().updateNodeNotes("a", "first");
		expect(useHistoryStore.getState().past).toHaveLength(1);
		store().setStatusConfig(PARKED_LIST);
		expect(useHistoryStore.getState().past).toHaveLength(0);
		expect(useHistoryStore.getState().future).toHaveLength(0);
		const nodes = structuredClone(store().schema?.nodes);
		expect(store().undo()).toBeNull();
		expect(store().schema?.nodes).toEqual(nodes);
		expect(store().nodeIndex.get("a")?.notes).toBe("first");
		expect(store().schema?.statusConfig).toEqual(PARKED_LIST);
	});

	it("does nothing when no roadmap is open", () => {
		resetStore();
		store().setStatusConfig(PARKED_LIST);
		expect(store().schema).toBeNull();
		expect(store().statusTick).toBe(0);
	});
});
