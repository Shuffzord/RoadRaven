// State of the tab's open / save dialog (browser mode), which stands in for
// the native one: the host asks for a path with `browser.pickPath`, and the
// renderer's own openFilePicker call lands here too (electroviewWs.ts).

import { create } from "zustand";
import type {
	BrowserHostRequests,
	BrowserTabRequests,
} from "../../../../../shared/browserProtocol";

export type PickParams = BrowserTabRequests["browser.pickPath"]["params"];
type Hello = BrowserHostRequests["browser.hello"]["response"];

/** What the dialog needs to know about the host's file system. */
export type HostPlaces = Pick<
	Hello,
	"homeDir" | "workspaceDir" | "pathSeparator"
>;

export interface PendingPick {
	id: number;
	params: PickParams;
	resolve: (path: string | null) => void;
}

interface PathDialogState {
	/** Asked-for paths, oldest first; the dialog shows the first. A second
	 *  request while one is open waits its turn instead of stacking dialogs. */
	picks: PendingPick[];
	places: HostPlaces;
}

export const usePathDialogStore = create<PathDialogState>(() => ({
	picks: [],
	places: { homeDir: "", workspaceDir: null, pathSeparator: "/" },
}));

let nextId = 1;

/** Ask the user for a path. `path: null` = cancelled. */
export function pickPath(params: PickParams): Promise<{ path: string | null }> {
	return new Promise((resolve) => {
		const pick: PendingPick = {
			id: nextId++,
			params,
			resolve: (path) => resolve({ path }),
		};
		usePathDialogStore.setState((s) => ({ picks: [...s.picks, pick] }));
	});
}

/** Close the dialog of `pick` with the user's answer. */
export function settlePick(pick: PendingPick, path: string | null): void {
	usePathDialogStore.setState((s) => ({
		picks: s.picks.filter((p) => p.id !== pick.id),
	}));
	pick.resolve(path);
}
