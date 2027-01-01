/** @vitest-environment jsdom */
// Check results belong to one roadmap: none of them outlives a switch to
// another, whichever answer comes in last.
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type { CheckState } from "../../../../../shared/checks";
import { useProofWatch } from "../../../src/mainview/hooks/useProofWatch";
import {
	answerChecksWith,
	refreshProof,
} from "../../../src/mainview/lib/checks";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const doc = (id: string): RoadmapSchema => ({
	version: "1.0",
	title: id,
	nodes: [{ id, title: id, status: "blocked", check: { run: ["ls"] } }],
});
const load = (id: string) =>
	useRoadmapStore.getState().loadSchema(doc(id), `/plans/${id}.json`);
const passed = (nodeId: string): CheckState => ({ nodeId, state: "passed" });

beforeEach(resetStore);
afterEach(() => {
	answerChecksWith({});
	useProofStore.setState({ states: {}, bareDone: {} });
	resetStore();
});

it("drops the old roadmap's results the moment another one is open", () => {
	const { unmount } = renderHook(() => useProofWatch());
	load("old");
	useProofStore.setState({ states: { old: passed("old") } });
	load("new");
	expect(useProofStore.getState().states).toEqual({});
	unmount();
});

it("ignores an answer about the old roadmap that comes in late", async () => {
	load("old");
	// The switch happens while the question is on its way.
	answerChecksWith({
		getCheckStates: async () => {
			load("new");
			return [passed("old")];
		},
	});
	const late = refreshProof();
	await late;
	expect(useProofStore.getState().states).toEqual({});
});

it("does not give a replaced check the old one's result", async () => {
	const { unmount } = renderHook(() => useProofWatch());
	load("a");
	let looks = 0;
	answerChecksWith({
		getCheckStates: async () => {
			// The check is replaced while the first look is on its way.
			if (++looks === 1)
				useRoadmapStore
					.getState()
					.updateNodesBatch([{ nodeId: "a", check: { run: ["another"] } }]);
			else return [{ nodeId: "a", state: "failed" }];
			await new Promise((resolve) => setTimeout(resolve, 100));
			return [passed("a")];
		},
	});
	const seen = new Set<string>();
	const stop = useProofStore.subscribe(({ states }) => {
		if (states.a) seen.add(states.a.state);
	});
	// And the look after the edit is not put off for five seconds.
	await vi.waitFor(() => expect([...seen]).toEqual(["failed"]), 2000);
	stop();
	unmount();
});

it("keeps the result when work starts under the check", async () => {
	load("a");
	answerChecksWith({
		getCheckStates: async () => {
			const check = { run: ["ls"], locked: true as const, startedUnder: ["b"] };
			useRoadmapStore.getState().updateNodesBatch([{ nodeId: "a", check }]);
			return [passed("a")];
		},
	});
	await refreshProof();
	expect(useProofStore.getState().states.a?.state).toBe("passed");
});
