// The host stopped on purpose (browser mode): its agent session ended, or
// Ctrl+C in the terminal. It says `browser.bye` first. Another agent's server
// may take over as host at once, so the tab waits a moment; if none is there
// by then it tells the user why, once per browser session.

import { create } from "zustand";
import { DESKTOP_APP_URL } from "../../../../../shared/browserProtocol";
import type { HostLink } from "./hostLink";

/** The download link to offer for the host's platform. There is no desktop
 *  app for macOS yet, so nothing is offered there. */
export function appLinkFor(platform: string): string | null {
	return platform === "darwin" ? null : DESKTOP_APP_URL;
}

interface StopNoticeState {
	/** grace: goodbye heard, waiting for another host, nothing on screen.
	 *  shown: the stop message is up, in place of the reconnect line. */
	phase: "none" | "grace" | "shown";
}

export const useStopNoticeStore = create<StopNoticeState>(() => ({
	phase: "none",
}));

const SEEN_KEY = "roadraven.stopNoticeShown";
const GRACE_MS = 3000;

/** Whether this browser session saw the message already; records that it
 *  has. A session that cannot be remembered (storage off) counts as new. */
function firstTimeThisSession(): boolean {
	try {
		if (sessionStorage.getItem(SEEN_KEY)) return false;
		sessionStorage.setItem(SEEN_KEY, "1");
	} catch {
		// Without storage the message can show again after a reload; that is
		// better than never.
	}
	return true;
}

type Link = Pick<HostLink, "onMessage" | "onState" | "isOpen">;

/** Follow the link's goodbyes; returns the undo. */
export function watchHostStop(link: Link): () => void {
	let timer: ReturnType<typeof setTimeout> | null = null;
	const reset = (): void => {
		if (timer) clearTimeout(timer);
		timer = null;
		useStopNoticeStore.setState({ phase: "none" });
	};
	link.onMessage("browser.bye", () => {
		reset();
		useStopNoticeStore.setState({ phase: "grace" });
		timer = setTimeout(() => {
			const show = !link.isOpen() && firstTimeThisSession();
			useStopNoticeStore.setState({ phase: show ? "shown" : "none" });
		}, GRACE_MS);
	});
	// A host is there (again): whatever was pending or on screen is moot.
	const off = link.onState((state) => {
		if (state.status === "open") reset();
	});
	return () => {
		off();
		reset();
	};
}
