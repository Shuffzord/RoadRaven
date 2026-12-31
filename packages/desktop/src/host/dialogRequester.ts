// Who a native dialog would be for. The desktop app pops an OS dialog; the
// host has none, so its dialog twins (./platform/dialogs.ts) need to know
// what started the call that reached them:
//
//   - a tab's own request (Save As, Import theme): that tab shows the dialog;
//   - an agent's saveFileAs: the path the agent passed stands in for the pick;
//   - anything else — the host's own autosave of an untitled document above
//     all — has nobody to ask and is a cancel.
//
// AsyncLocalStorage carries this down the async call chain of exactly that
// one request, so two requests in flight at once cannot see each other's.

import { AsyncLocalStorage } from "node:async_hooks";
import type { BrowserTabRequests } from "../../../../shared/browserProtocol.ts";

type PickPathParams = BrowserTabRequests["browser.pickPath"]["params"];

export type DialogRequester =
	| {
			kind: "tab";
			/** Shows the path dialog in that tab; null = cancelled. */
			pickPath: (params: PickPathParams) => Promise<string | null>;
	  }
	| {
			kind: "agent";
			/** The `path` argument of the agent's saveFileAs. */
			path: string;
			/** Set by the dialog twin when it turns the path down, for the reply. */
			refusal?: string;
			/** False once the roadmap the agent asked to save is no longer the
			 *  open one (documentHost.ts openRoadmapWatch). */
			stillOpen: () => boolean;
			/** Set by the dialog twin when that is why nothing was saved. */
			replaced?: boolean;
	  };

const storage = new AsyncLocalStorage<DialogRequester>();

export function withDialogRequester<T>(
	requester: DialogRequester,
	fn: () => T,
): T {
	return storage.run(requester, fn);
}

export function currentDialogRequester(): DialogRequester | undefined {
	return storage.getStore();
}
