// View commands an agent tool issued on the host (cameraFitView, revealNode),
// replayed in the tab (browser mode). The host has no canvas; the tab does.

import type { BrowserTabMessages } from "../../../../../shared/browserProtocol";
import { requestNodeFocus } from "../lib/focusRequest";
import type { PanAlign } from "../lib/viewportMath";
import { useRoadmapStore } from "../store/roadmapStore";

type ViewCommand = BrowserTabMessages["browser.view"];

// A reveal can arrive ahead of the snapshot that holds its node: the host
// sends the command when the tool runs and the snapshot a moment later.
const HOLD_MS = 3000;
let held: { command: ViewCommand; since: number } | null = null;

export function runViewCommand(command: ViewCommand, since = Date.now()): void {
	if (command.event === "roadraven:fit-view") {
		// Dispatches the window event the canvas listens for.
		useRoadmapStore.getState().fitView();
		return;
	}
	const { nodeId, align, select, rename } = command.detail;
	if (!useRoadmapStore.getState().nodeIndex.has(nodeId)) {
		held = { command, since };
		return;
	}
	held = null;
	requestNodeFocus(nodeId, { align: align as PanAlign, select, rename });
}

/** Called after every applied host state: the held reveal may now have its node. */
export function retryHeldViewCommand(now = Date.now()): void {
	const waiting = held;
	held = null;
	if (waiting && now - waiting.since <= HOLD_MS) {
		runViewCommand(waiting.command, waiting.since);
	}
}
