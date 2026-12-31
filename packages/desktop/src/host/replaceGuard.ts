// An agent's createRoadmap goes through the dispatcher the desktop app uses
// (agentRpcHandler.ts), which replaces the open roadmap without a look at
// what is in it, in a file operation it queues itself. The host cannot put a
// check into that operation, but the operation calls the main half's newFile
// right before it replaces anything, and the main half is the host's. This
// carries the question down the async call chain of that one request, the
// way ./dialogRequester.ts carries who a dialog is for.

import { AsyncLocalStorage } from "node:async_hooks";

export interface ReplaceGuard {
	/** True while the open roadmap is as it was when the request was let through. */
	unchanged: () => boolean;
	/** Set when the replace was turned down, for the request's answer. */
	refused: boolean;
}

const storage = new AsyncLocalStorage<ReplaceGuard>();

export function withReplaceGuard<T>(guard: ReplaceGuard, fn: () => T): T {
	return storage.run(guard, fn);
}

/**
 * Called by the main half's newFile, inside the file operation that is about
 * to replace the open roadmap. Throws when that operation belongs to a
 * guarded request and the roadmap changed while it waited for its turn.
 */
export function refuseChangedRoadmap(): void {
	const guard = storage.getStore();
	if (!guard || guard.unchanged()) return;
	guard.refused = true;
	throw new Error("The roadmap changed while the request waited for its turn.");
}
