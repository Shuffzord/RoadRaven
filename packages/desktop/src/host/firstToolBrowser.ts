// When the browser opens without being asked: on the first tool call an
// agent makes. The host decides this, not the MCP server that happens to
// send the call: any number of MCP server processes share one host, and only
// the host sees every one of them and knows whether a tab is connected.

/**
 * How long a tab that was open before this host started needs to find it
 * again (the tab's reconnect interval tops out below this). A first tool
 * call inside that time waits it out before opening a second tab.
 */
export const TAB_RECONNECT_GRACE_MS = 6_000;

export interface FirstToolOpener {
	/** Called for every agent request; acts on the first. */
	onToolCall(): void;
	/** The host is stopping: a pending open must not fire. */
	cancel(): void;
}

/**
 * Opens the browser (`open`) at most once per host: on the first tool call,
 * and only when no tab is connected once the reconnect grace has passed.
 * `enabled` is the embedder's verdict on whether a browser may be opened at
 * all (ROADRAVEN_NO_OPEN, CI, no display, a `serve` that handled it itself).
 */
export function firstToolOpener(
	enabled: boolean,
	tabCount: () => number,
	open: () => void,
	hostStartedAt: number,
): FirstToolOpener {
	let offered = !enabled;
	let pending: ReturnType<typeof setTimeout> | null = null;
	const openUnlessTab = (): void => {
		pending = null;
		if (tabCount() === 0) open();
	};
	return {
		onToolCall() {
			if (offered) return;
			offered = true;
			const wait = hostStartedAt + TAB_RECONNECT_GRACE_MS - Date.now();
			if (wait <= 0) {
				openUnlessTab();
				return;
			}
			pending = setTimeout(openUnlessTab, wait);
			pending.unref?.();
		},
		cancel() {
			offered = true;
			if (pending) clearTimeout(pending);
			pending = null;
		},
	};
}
