// The tab's key to the host (browser mode). The link an agent prints carries
// it as `?t=<token>`; the host keeps the same token across restarts, so a tab
// that remembers it can reconnect and be reloaded.

import {
	BROWSER_RPC_PATH,
	BROWSER_TOKEN_PARAM,
} from "../../../../../shared/browserProtocol";

const STORAGE_KEY = "roadraven.browserToken";

/** The slice of `window` the token flow touches (tests hand in a fake). */
export interface TokenWindow {
	location: { href: string };
	history: {
		state: unknown;
		replaceState(data: unknown, unused: string, url: string): void;
	};
	localStorage: Pick<Storage, "getItem" | "setItem">;
}

function remember(win: TokenWindow, token: string): boolean {
	try {
		win.localStorage.setItem(STORAGE_KEY, token);
		return true;
	} catch {
		// Storage is off (private mode, a locked-down profile).
		return false;
	}
}

function recall(win: TokenWindow): string | null {
	try {
		return win.localStorage.getItem(STORAGE_KEY);
	} catch {
		return null;
	}
}

/**
 * The token for this page load: from the address bar when the link carries
 * one (it replaces a remembered one: the newest link is the valid one), else
 * the remembered one. A token taken from the address is removed from it, so
 * it does not sit in the history, a bookmark or a shared screen. Where it
 * cannot be remembered it stays in the address, or a reload would lose it.
 */
export function takeToken(win: TokenWindow = window): string | null {
	const url = new URL(win.location.href);
	const fromAddress = url.searchParams.get(BROWSER_TOKEN_PARAM);
	if (!fromAddress) return recall(win);
	if (remember(win, fromAddress)) {
		url.searchParams.delete(BROWSER_TOKEN_PARAM);
		win.history.replaceState(
			win.history.state,
			"",
			`${url.pathname}${url.search}${url.hash}`,
		);
	}
	return fromAddress;
}

/** `ws(s)://<this host>/rpc?t=<token>` for the page at `href`. */
export function rpcUrl(href: string, token: string): string {
	const url = new URL(BROWSER_RPC_PATH, href);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	url.searchParams.set(BROWSER_TOKEN_PARAM, token);
	return url.toString();
}
