/** @vitest-environment jsdom */
// Browser mode: the host said goodbye (its agent session ended). If no host
// is back a few seconds later the tab says why, once per browser session.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_APP_URL } from "../../../../../shared/browserProtocol";
import type { LinkState } from "../../../src/mainview/browser/hostLink";

const { link } = vi.hoisted(() => {
	type State = {
		status: "connecting" | "open" | "reconnecting";
		refused: boolean;
	};
	const listeners = new Set<(state: State) => void>();
	const messages: Record<string, (payload: never) => unknown> = {};
	return {
		link: {
			listeners,
			messages,
			open: true,
			isOpen() {
				return this.open;
			},
			onMessage(name: string, handler: (payload: never) => unknown) {
				messages[name] = handler;
			},
			onState(listener: (state: State) => void) {
				listeners.add(listener);
				listener({
					status: this.open ? "open" : "reconnecting",
					refused: false,
				});
				return () => listeners.delete(listener);
			},
		},
	};
});

vi.mock("../../../src/mainview/browser/hostLink", () => ({
	hostLink: () => link,
}));

import { ConnectionBanner } from "../../../src/mainview/browser/ConnectionBanner";
import {
	appLinkFor,
	useStopNoticeStore,
	watchHostStop,
} from "../../../src/mainview/browser/stopNotice";
import { useBrowserModeStore } from "../../../src/mainview/store/browserModeStore";

function tell(status: LinkState["status"]) {
	link.open = status === "open";
	act(() => {
		for (const listener of link.listeners) listener({ status, refused: false });
	});
}

/** The host announces its stop and closes the socket. */
function bye() {
	act(() => {
		link.messages["browser.bye"]({ reason: "host-stopped" } as never);
	});
	tell("reconnecting");
}

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const phase = () => useStopNoticeStore.getState().phase;

let unwatch: () => void;

beforeEach(() => {
	vi.useFakeTimers();
	sessionStorage.clear();
	link.open = true;
	useStopNoticeStore.setState({ phase: "none" });
	useBrowserModeStore.setState({ appLink: DESKTOP_APP_URL });
	unwatch = watchHostStop(link);
});

afterEach(() => {
	unwatch();
	cleanup();
	link.listeners.clear();
	vi.useRealTimers();
	useBrowserModeStore.setState({ appLink: null });
});

describe("appLinkFor", () => {
	it("offers the desktop app except on macOS, which has none yet", () => {
		expect(appLinkFor("win32")).toBe(DESKTOP_APP_URL);
		expect(appLinkFor("linux")).toBe(DESKTOP_APP_URL);
		expect(appLinkFor("darwin")).toBeNull();
	});
});

describe("watchHostStop", () => {
	it("says nothing for three seconds, then shows the message", () => {
		bye();
		expect(phase()).toBe("grace");
		pass(2999);
		expect(phase()).toBe("grace");
		pass(1);
		expect(phase()).toBe("shown");
	});

	it("says nothing at all when a host is back in time", () => {
		bye();
		pass(1500);
		tell("open");
		expect(phase()).toBe("none");
		pass(5000);
		expect(phase()).toBe("none");
	});

	it("takes the message away when a host comes back later", () => {
		bye();
		pass(3000);
		tell("open");
		expect(phase()).toBe("none");
	});

	it("shows the message at most once per browser session", () => {
		bye();
		pass(3000);
		expect(phase()).toBe("shown");
		tell("open");
		bye();
		pass(3000);
		expect(phase()).toBe("none");
		// A reload of the tab in the same session does not bring it back either.
		unwatch();
		unwatch = watchHostStop(link);
		tell("open");
		bye();
		pass(3000);
		expect(phase()).toBe("none");
	});

	it("does nothing for a connection that is lost without a goodbye", () => {
		tell("reconnecting");
		pass(10_000);
		expect(phase()).toBe("none");
	});

	it("still shows the message where the session cannot be remembered", () => {
		const getItem = vi
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(() => {
				throw new Error("storage is off");
			});
		const setItem = vi
			.spyOn(Storage.prototype, "setItem")
			.mockImplementation(() => {
				throw new Error("storage is off");
			});
		bye();
		pass(3000);
		expect(phase()).toBe("shown");
		getItem.mockRestore();
		setItem.mockRestore();
	});
});

describe("ConnectionBanner after a goodbye", () => {
	it("keeps quiet during the wait instead of showing the reconnect line", () => {
		render(<ConnectionBanner />);
		bye();
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("shows the stop message with a link to the app, in place of the reconnect line", () => {
		render(<ConnectionBanner />);
		bye();
		pass(3000);
		const notes = screen.getAllByRole("status");
		expect(notes.length).toBe(1);
		expect(notes[0].textContent).toContain(
			"RoadRaven stopped with your agent session. The desktop app keeps running.",
		);
		expect(notes[0].textContent).not.toContain("Reconnecting");
		const app = screen.getByRole("link", { name: "Get the app" });
		expect(app.getAttribute("href")).toBe(DESKTOP_APP_URL);
		expect(app.getAttribute("target")).toBe("_blank");
		expect(app.getAttribute("rel")).toBe("noopener");
	});

	it("mentions no app on macOS", () => {
		useBrowserModeStore.setState({ appLink: appLinkFor("darwin") });
		render(<ConnectionBanner />);
		bye();
		pass(3000);
		expect(screen.getByRole("status").textContent).toBe(
			"RoadRaven stopped with your agent session.",
		);
		expect(screen.queryByRole("link")).toBeNull();
	});

	it("goes back to the plain reconnect line once dismissed, and does not return", () => {
		render(<ConnectionBanner />);
		bye();
		pass(3000);
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
		});
		expect(screen.getByRole("status").textContent).toBe(
			"Reconnecting to RoadRaven…",
		);
		pass(60_000);
		expect(screen.getByRole("status").textContent).toBe(
			"Reconnecting to RoadRaven…",
		);
	});

	it("shows only the reconnect line for a loss without a goodbye", () => {
		render(<ConnectionBanner />);
		tell("reconnecting");
		pass(10_000);
		expect(screen.getByRole("status").textContent).toBe(
			"Reconnecting to RoadRaven…",
		);
		expect(screen.queryByRole("link")).toBeNull();
	});
});
