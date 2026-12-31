// The node / status allowlist follows the schema to the event server, which
// only takes events for nodes and statuses the open roadmap has.

import { pushAllowlistFromStore } from "./rpc";
import { useRoadmapStore } from "./store/roadmapStore";

/**
 * Push the allowlist whenever the schema changes what it holds. Outside
 * React, like startAutosave: App.tsx runs it for the window's lifetime, and
 * the browser-mode host (src/host) runs it on the document it holds. Returns
 * the stop function.
 *
 * Plain store.subscribe with manual prev-value tracking (no
 * subscribeWithSelector — I-01). dataKey changes on every structural edit;
 * statusConfig identity changes when the user edits status entries.
 */
export function startAllowlistSync(): () => void {
	let prevDataKey = useRoadmapStore.getState().dataKey;
	let prevStatusConfig = useRoadmapStore.getState().schema?.statusConfig;
	return useRoadmapStore.subscribe((state) => {
		const statusConfig = state.schema?.statusConfig;
		if (state.dataKey === prevDataKey && statusConfig === prevStatusConfig) {
			return;
		}
		prevDataKey = state.dataKey;
		prevStatusConfig = statusConfig;
		void pushAllowlistFromStore();
	});
}
