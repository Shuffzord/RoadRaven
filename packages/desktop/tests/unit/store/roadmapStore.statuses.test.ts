// Statuses per roadmap (st-app): the store writes any status the open roadmap
// declares, refuses one it does not, and new roadmaps and nodes take their
// statuses from core's constants and the roadmap's default open status.
import { afterEach, describe, expect, it } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../../packages/core/src/statusCategory";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const ROOT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const CHILD_ID = "11111111-2222-4333-8444-555555555555";

function load(
	statusConfig: RoadmapSchema["statusConfig"],
	childStatus = "not-started",
): void {
	const schema: RoadmapSchema = {
		version: "1.0",
		title: "Statuses",
		...(statusConfig ? { statusConfig } : {}),
		nodes: [
			{
				id: ROOT_ID,
				title: "Root",
				status: "not-started",
				children: [{ id: CHILD_ID, title: "Child", status: childStatus }],
			},
		],
	};
	useRoadmapStore.getState().loadSchema(schema, "/tmp/statuses.json");
}

const statusOf = (id: string) =>
	useRoadmapStore.getState().nodeIndex.get(id)?.status;

const CUSTOM = [
	{ id: "todo", label: "To do", category: "open" as const },
	{ id: "review", label: "In Review", category: "active" as const },
	{ id: "parked", label: "Parked", category: "waiting" as const },
	{ id: "shipped", label: "Shipped", category: "done" as const },
];

afterEach(() => {
	resetStore();
});

describe("updateNodeStatus follows the roadmap's statuses", () => {
	it("writes a custom status the roadmap declares", () => {
		load(CUSTOM, "todo");
		const before = useRoadmapStore.getState().statusTick;
		useRoadmapStore.getState().updateNodeStatus(CHILD_ID, "review");
		expect(statusOf(CHILD_ID)).toBe("review");
		expect(useRoadmapStore.getState().statusTick).toBe(before + 1);
	});

	it("refuses an id the roadmap does not declare, built-in ones included", () => {
		load(CUSTOM, "todo");
		useRoadmapStore.getState().updateNodeStatus(CHILD_ID, "nonsense");
		useRoadmapStore.getState().updateNodeStatus(CHILD_ID, "in-progress");
		expect(statusOf(CHILD_ID)).toBe("todo");
	});

	it("a roadmap without statusConfig takes the built-in four and nothing else", () => {
		load(undefined);
		useRoadmapStore.getState().updateNodeStatus(CHILD_ID, "review");
		expect(statusOf(CHILD_ID)).toBe("not-started");
		useRoadmapStore.getState().updateNodeStatus(CHILD_ID, "blocked");
		expect(statusOf(CHILD_ID)).toBe("blocked");
	});

	it("undo restores a status the file carried, even one the list does not declare", () => {
		load(
			NEW_ROADMAP_STATUS_CONFIG.map((e) => ({ ...e })),
			"in-progress",
		);
		useRoadmapStore.getState().updateNodeStatus(CHILD_ID, "building");
		expect(statusOf(CHILD_ID)).toBe("building");
		useRoadmapStore.getState().undo();
		expect(statusOf(CHILD_ID)).toBe("in-progress");
	});
});

describe("new roadmaps and new nodes", () => {
	it("a new untitled roadmap starts with the five-status set and its categories", () => {
		useRoadmapStore.getState().newUntitledSchema();
		const schema = useRoadmapStore.getState().schema;
		expect(schema?.statusConfig).toEqual(NEW_ROADMAP_STATUS_CONFIG);
		expect(schema?.nodes[0]?.status).toBe("not-started");
	});

	it("a new child and new siblings take the roadmap's default open status", () => {
		load(CUSTOM, "review");
		const store = useRoadmapStore.getState();
		const child = store.addChild(ROOT_ID, "New child");
		const below = useRoadmapStore.getState().addSiblingBelow(CHILD_ID);
		const above = useRoadmapStore.getState().addSiblingAbove(CHILD_ID);
		expect(child && statusOf(child)).toBe("todo");
		expect(below && statusOf(below)).toBe("todo");
		expect(above && statusOf(above)).toBe("todo");
	});

	it("a roadmap without statusConfig still gives new nodes not-started", () => {
		load(undefined);
		const child = useRoadmapStore.getState().addChild(ROOT_ID, "New child");
		expect(child && statusOf(child)).toBe("not-started");
	});
});
