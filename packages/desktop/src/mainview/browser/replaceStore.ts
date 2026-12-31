// The question the tab asks when the host has another roadmap (or none) open
// and this tab still has edits the host never received (browser mode).
// replaceQuestion.ts raises it for docSync.ts; ReplaceDialog.tsx shows it.

import { create } from "zustand";

export type ReplaceChoice = "mine" | "host";

export interface PendingReplace {
	/** The file the host has open now; null for an unsaved roadmap or none. */
	hostFile: string | null;
	hostHasDocument: boolean;
	/** The file of the tab's copy; null for an unsaved roadmap. */
	mineFile: string | null;
	/** "Keep mine" is under way. */
	busy: boolean;
	/** Why "Keep mine" did not work; the question stays open. */
	error: string | null;
	resolve: (choice: ReplaceChoice) => void;
}

export const useReplaceStore = create<{ pending: PendingReplace | null }>(
	() => ({ pending: null }),
);
