/** @vitest-environment jsdom */
// Browser mode: an agent's camera commands, replayed in the tab.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import {
	retryHeldViewCommand,
	runViewCommand,
} from "../../../src/mainview/browser/viewCommands";
import { FOCUS_NODE_EVENT } from "../../../src/mainview/lib/focusRequest";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const SCHEMA: RoadmapSchema = {
	version: "1.0",
	title: "T",
	nodes: [{ id: "R", title: "Root", status: "not-started" }],
};

const reveal = (nodeId: string) =>
	({
		event: "roadraven:focus-node",
		detail: { nodeId, align: "center", select: true, rename: false },
	}) as const;

function listen(name: string) {
	const seen = vi.fn();
	window.addEventListener(name, seen);
	return { seen, stop: () => window.removeEventListener(name, seen) };
}

afterEach(() => {
	resetStore();
});

describe("runViewCommand", () => {
	it("fit-view raises the window event the canvas listens for", () => {
		const { seen, stop } = listen("roadraven:fit-view");
		runViewCommand({ event: "roadraven:fit-view" });
		stop();
		expect(seen).toHaveBeenCalledTimes(1);
	});

	it("focus-node selects the node and asks the canvas to reveal it", () => {
		useRoadmapStore.getState().loadSchema(SCHEMA, "/p.json");
		const { seen, stop } = listen(FOCUS_NODE_EVENT);
		runViewCommand(reveal("R"));
		stop();
		expect(useRoadmapStore.getState().selectedNodeId).toBe("R");
		expect((seen.mock.calls[0][0] as CustomEvent).detail).toEqual({
			nodeId: "R",
			align: "center",
			select: true,
			rename: false,
		});
	});

	it("holds a reveal whose node has not arrived and runs it after the next snapshot", () => {
		useRoadmapStore.getState().loadSchema(SCHEMA, "/p.json");
		const { seen, stop } = listen(FOCUS_NODE_EVENT);
		runViewCommand(reveal("NEW"), 1000);
		expect(seen).not.toHaveBeenCalled();
		useRoadmapStore.getState().addChild("R", "New", "NEW");
		retryHeldViewCommand(1200);
		stop();
		expect(seen).toHaveBeenCalledTimes(1);
		expect(useRoadmapStore.getState().focusedNodeId).toBe("NEW");
	});

	it("forgets a held reveal that waited too long", () => {
		useRoadmapStore.getState().loadSchema(SCHEMA, "/p.json");
		const { seen, stop } = listen(FOCUS_NODE_EVENT);
		runViewCommand(reveal("LATE"), 1000);
		useRoadmapStore.getState().addChild("R", "Late", "LATE");
		retryHeldViewCommand(1000 + 3001);
		retryHeldViewCommand(1000 + 3002);
		stop();
		expect(seen).not.toHaveBeenCalled();
	});
});
