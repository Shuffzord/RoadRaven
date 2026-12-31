/** @vitest-environment jsdom */
// Browser mode: the line the tab shows while it has no host.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LinkState } from "../../../src/mainview/browser/hostLink";

const { link } = vi.hoisted(() => {
	const listeners = new Set<(state: unknown) => void>();
	return {
		link: {
			listeners,
			onState(listener: (state: unknown) => void) {
				listeners.add(listener);
				listener({ status: "connecting", refused: false });
				return () => listeners.delete(listener);
			},
		},
	};
});

vi.mock("../../../src/mainview/browser/hostLink", () => ({
	hostLink: () => link,
}));

import {
	ConnectionBanner,
	connectionText,
} from "../../../src/mainview/browser/ConnectionBanner";

const tell = (state: LinkState) =>
	act(() => {
		for (const listener of link.listeners) listener(state);
	});

afterEach(() => {
	cleanup();
});

describe("connectionText", () => {
	it("is silent while connected", () => {
		expect(connectionText({ status: "open", refused: false })).toBeNull();
	});

	it("names the state while not connected", () => {
		expect(connectionText({ status: "connecting", refused: false })).toBe(
			"Connecting to RoadRaven…",
		);
		expect(connectionText({ status: "reconnecting", refused: false })).toBe(
			"Reconnecting to RoadRaven…",
		);
	});

	it("says what to do when the host refuses the tab", () => {
		expect(connectionText({ status: "reconnecting", refused: true })).toContain(
			"npx @roadraven/mcp",
		);
	});
});

describe("ConnectionBanner", () => {
	it("shows while the link is down and goes away when it is open", () => {
		render(<ConnectionBanner />);
		expect(screen.getByRole("status").textContent).toBe(
			"Connecting to RoadRaven…",
		);
		tell({ status: "open", refused: false });
		expect(screen.queryByRole("status")).toBeNull();
		tell({ status: "reconnecting", refused: false });
		expect(screen.getByRole("status").textContent).toBe(
			"Reconnecting to RoadRaven…",
		);
	});

	it("stops listening when unmounted", () => {
		const { unmount } = render(<ConnectionBanner />);
		expect(link.listeners.size).toBe(1);
		unmount();
		expect(link.listeners.size).toBe(0);
	});
});
