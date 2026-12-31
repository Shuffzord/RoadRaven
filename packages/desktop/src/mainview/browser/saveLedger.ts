// Whether this tab has anything of its own for the host to save (browser
// mode). The host saves its own changes; a save from the tab is only passed
// on when the tab sent an edit the host has not written yet, or the user
// asked for a write. Counts, not content: an edit the host took is "sent"
// whatever became of it since.

export interface SaveLedger {
	/** An edit went to the host. */
	sent(): void;
	/** The user asked for a write (Ctrl+S, the save indicator's retry): the
	 *  next save goes to the host even with nothing unsent. */
	requested(): void;
	/** The save that is about to go out answers the user's request. */
	takeRequest(): void;
	/** The edits sent so far; `confirm` it once a save covering them worked. */
	mark(): number;
	/** The host wrote, or dropped, everything up to `mark`. */
	confirm(mark: number): void;
	/** Nothing of this tab's waits for a save. */
	settled(): boolean;
}

export function createSaveLedger(): SaveLedger {
	// Edits sent to the host / covered by a save the host confirmed. Equal
	// means the tab has nothing of its own for the host to save.
	let sentEdits = 0;
	let savedEdits = 0;
	let saveAsked = false;
	return {
		sent: () => {
			sentEdits++;
		},
		requested: () => {
			saveAsked = true;
		},
		takeRequest: () => {
			saveAsked = false;
		},
		mark: () => sentEdits,
		confirm: (mark) => {
			savedEdits = mark;
		},
		settled: () => sentEdits === savedEdits && !saveAsked,
	};
}
