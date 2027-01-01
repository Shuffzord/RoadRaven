/** @vitest-environment jsdom */
// Keeps the cards' proof current: at once, after an edit, every 5 s, and
// every second while a check runs.
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CheckState, CheckStateName } from "../../../../../shared/checks";

const { getCheckStates } = vi.hoisted(() => ({
	getCheckStates: vi.fn<() => Promise<CheckState[]>>(),
}));
vi.mock("../../../src/mainview/rpc", () => ({
	electroview: { rpc: { request: { getCheckStates } } },
}));

import { useProofWatch } from "../../../src/mainview/hooks/useProofWatch";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const store = () => useRoadmapStore.getState();
const answer = (state: CheckStateName) =>
	getCheckStates.mockResolvedValue([{ nodeId: "n1", state }]);

function seed(check?: { run: string[] }): void {
	store().loadSchema(
		{
			version: "1.0",
			title: "Watch",
			nodes: [{ id: "n1", title: "Node", status: "not-started", check }],
		},
		"/tmp/watch.json",
	);
}

/** Start the hook and let its first look end. */
async function start() {
	const hook = renderHook(() => useProofWatch());
	await vi.advanceTimersByTimeAsync(0);
	getCheckStates.mockClear();
	return hook;
}

/** Looks made within the next `ms`. */
async function looksIn(ms: number): Promise<number> {
	const before = getCheckStates.mock.calls.length;
	await vi.advanceTimersByTimeAsync(ms);
	return getCheckStates.mock.calls.length - before;
}

beforeEach(async () => {
	// Resolve the dynamic import before the clock is faked.
	await import("../../../src/mainview/rpc");
	vi.useFakeTimers();
	resetStore();
	useProofStore.setState({ states: {}, pending: null });
	answer("not-run");
});

afterEach(() => {
	vi.useRealTimers();
	resetStore();
	getCheckStates.mockReset();
});

it("fills the store at once", async () => {
	seed({ run: ["true"] });
	await start();
	expect(useProofStore.getState().states.n1?.state).toBe("not-run");
});

it("looks again every 5 s", async () => {
	seed({ run: ["true"] });
	await start();
	expect(await looksIn(4999)).toBe(0);
	expect(await looksIn(1)).toBe(1);
	expect(await looksIn(5000)).toBe(1);
});

it("looks every second while a check runs", async () => {
	seed({ run: ["true"] });
	answer("running");
	await start();
	expect(await looksIn(1000)).toBe(1);
	answer("passed");
	expect(await looksIn(1000)).toBe(1);
	expect(await looksIn(4999)).toBe(0);
});

it("looks once, 200 ms after the last of several edits", async () => {
	seed({ run: ["true"] });
	await start();
	store().updateNodeStatus("n1", "in-progress");
	await vi.advanceTimersByTimeAsync(100);
	store().updateNodeStatus("n1", "blocked");
	expect(await looksIn(199)).toBe(0);
	expect(await looksIn(1)).toBe(1);
});

it("asks nothing for a roadmap without checks", async () => {
	seed();
	await start();
	expect(await looksIn(20_000)).toBe(0);
});

it("stops on unmount", async () => {
	seed({ run: ["true"] });
	const { unmount } = await start();
	unmount();
	store().updateNodeStatus("n1", "in-progress");
	expect(await looksIn(20_000)).toBe(0);
});
