// The roadmap store as docSync.ts uses it (browser mode): it reads the store,
// writes the host's state into it, and has to tell those writes from the
// user's edits, which go back to the host.

import { withoutHistory } from "../store/historyStore";
import { useRoadmapStore } from "../store/roadmapStore";

export type Store = ReturnType<typeof useRoadmapStore.getState>;

export interface StoreWatch {
	state(): Store;
	/** Write the host's state: outside the undo ring, and not reported to
	 *  `watch` as an edit. */
	write(write: () => void): void;
	/** `write` for plain fields. */
	patch(fields: Partial<Store>): void;
	/** Call `onEdit` when someone else changes the document (its schema or
	 *  its file). Returns the undo. */
	watch(onEdit: () => void): () => void;
}

export function createStoreWatch(): StoreWatch {
	// What the subscriber last saw, to tell a document change from any other
	// store update (camera, selection, liveTick).
	let seenSchema = useRoadmapStore.getState().schema;
	let seenPath = useRoadmapStore.getState().filePath;
	// True while this module writes the store: those writes are the host's
	// state arriving, not edits to send back.
	let applying = false;

	function write(run: () => void): void {
		applying = true;
		try {
			withoutHistory(run);
		} finally {
			applying = false;
			seenSchema = useRoadmapStore.getState().schema;
			seenPath = useRoadmapStore.getState().filePath;
		}
	}

	return {
		state: () => useRoadmapStore.getState(),
		write,
		patch: (fields) => write(() => useRoadmapStore.setState(fields)),
		watch: (onEdit) =>
			useRoadmapStore.subscribe((state) => {
				if (applying) return;
				if (state.schema === seenSchema && state.filePath === seenPath) return;
				seenSchema = state.schema;
				seenPath = state.filePath;
				onEdit();
			}),
	};
}
