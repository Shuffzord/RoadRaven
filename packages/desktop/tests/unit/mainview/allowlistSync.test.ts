// The node / status allowlist follows the schema to the event server: the
// subscription App.tsx and the browser-mode host both run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";

const { pushAllowlistFromStore } = vi.hoisted(() => ({
	pushAllowlistFromStore: vi.fn(),
}));

vi.mock("../../../src/mainview/rpc", () => ({ pushAllowlistFromStore }));

import { startAllowlistSync } from "../../../src/mainview/allowlistSync";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const PLAN: RoadmapSchema = {
	version: "1.0",
	title: "Plan",
	statusConfig: [
		{ id: "todo", label: "To do", category: "open" },
		{ id: "done", label: "Done", category: "done" },
	],
	nodes: [{ id: "R", title: "Root", status: "todo" }],
};

const store = () => useRoadmapStore.getState();
let stop: () => void;

beforeEach(() => {
	resetStore();
	store().loadSchema(structuredClone(PLAN), "/work/plan.json");
	pushAllowlistFromStore.mockClear();
	stop = startAllowlistSync();
});

afterEach(() => {
	stop();
	resetStore();
});

describe("allowlist sync", () => {
	it("pushes when the tree changes", () => {
		store().addChild("R");
		expect(pushAllowlistFromStore).toHaveBeenCalledTimes(1);
	});

	it("pushes when the status list changes", () => {
		store().setStatusConfig([{ id: "todo", label: "To do", category: "open" }]);
		expect(pushAllowlistFromStore).toHaveBeenCalledTimes(1);
	});

	it("does not push for a change that leaves nodes and statuses as they are", () => {
		store().setSelectedNode("R");
		store().updateNodeStatus("R", "done");
		store().updateNodeNotes("R", "typed");
		expect(pushAllowlistFromStore).not.toHaveBeenCalled();
	});

	it("stops with the function it returned", () => {
		stop();
		store().addChild("R");
		expect(pushAllowlistFromStore).not.toHaveBeenCalled();
	});
});
