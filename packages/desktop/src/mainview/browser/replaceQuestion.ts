// The question itself (browser mode): the host came back with another
// roadmap, or none, while this tab holds edits it never received. This module
// holds the host's state back and keeps the dialog's store (replaceStore.ts,
// ReplaceDialog.tsx) in step; what each answer does is docSync.ts's business.

import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import { type ReplaceChoice, useReplaceStore } from "./replaceStore";
import type { StoreWatch } from "./storeWatch";

export interface ReplaceQuestion {
	/** The host's newest state while the user is asked whether it may replace
	 *  the tab's unsent edits; null when nothing is asked. */
	held(): DocSnapshot | null;
	/** Hold `snapshot` back and ask the user. Asked again with a newer
	 *  snapshot, the open dialog follows it. */
	ask(snapshot: DocSnapshot): void;
	/** The question is settled, or no longer needed. */
	stop(): void;
	/** "Keep mine" is under way. */
	busy(): void;
	/** "Keep mine" did not work; the question stays open with `error`. */
	failed(error: string): void;
}

export function createReplaceQuestion(
	tab: StoreWatch,
	onAnswer: (choice: ReplaceChoice, snapshot: DocSnapshot) => void,
): ReplaceQuestion {
	let asking: DocSnapshot | null = null;

	// Nothing is sent until the user answers, so a save could only fail.
	function pauseAutosave(paused: boolean): void {
		if (tab.state().autosavePaused === paused) return;
		tab.patch({ autosavePaused: paused });
	}

	function resolve(choice: ReplaceChoice): void {
		if (asking) onAnswer(choice, asking);
	}

	return {
		held: () => asking,
		ask(snapshot) {
			asking = snapshot;
			pauseAutosave(true);
			const open = useReplaceStore.getState().pending;
			useReplaceStore.setState({
				pending: {
					busy: open?.busy ?? false,
					error: open?.error ?? null,
					hostFile: snapshot.filePath,
					hostHasDocument: snapshot.schema !== null,
					mineFile: tab.state().filePath,
					resolve,
				},
			});
		},
		stop() {
			asking = null;
			useReplaceStore.setState({ pending: null });
			pauseAutosave(false);
		},
		busy() {
			useReplaceStore.setState((s) => ({
				pending: s.pending && { ...s.pending, busy: true, error: null },
			}));
		},
		failed(error) {
			useReplaceStore.setState((s) => ({
				pending: s.pending && { ...s.pending, busy: false, error },
			}));
		},
	};
}
