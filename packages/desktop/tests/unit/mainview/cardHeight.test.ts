import { describe, expect, it } from "vitest";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import {
	selectTallestCardHeight,
	tallestCardHeight,
} from "../../../src/mainview/lib/cardHeight";

const node = (over: Partial<RoadmapNode> = {}): RoadmapNode => ({
	id: "n",
	title: "Bump",
	status: "not-started",
	...over,
});

// Heights of real cards, measured in Chromium at the default density.
const FOUR_LINES =
	"Dependency bumps: clear the high and critical findings so the audit can join the gate";
const FIVE_LINES =
	"CI additions: Landing build and tests, secret scan on pull requests, dependency audit, all behind the one gate job";

describe("tallestCardHeight", () => {
	it("is 0 for no nodes", () => {
		expect(tallestCardHeight([])).toBe(0);
	});

	it("a one-line leaf is close to its rendered 66px", () => {
		expect(tallestCardHeight([node()])).toBe(65);
	});

	it("a two-line parent fits the 100px base slot exactly", () => {
		expect(
			tallestCardHeight([
				node({
					title: "Root with a title of two lines here ok",
					children: [node({ id: "c" })],
				}),
			]),
		).toBe(100);
	});

	it("grows by a line per wrapped title line (rendered: 116px and 133px)", () => {
		expect(tallestCardHeight([node({ title: FOUR_LINES })])).toBe(116);
		expect(tallestCardHeight([node({ title: FIVE_LINES })])).toBe(133);
	});

	it("adds the pull request line, the branch line and a parent's progress line", () => {
		const plain = tallestCardHeight([node()]);
		expect(tallestCardHeight([node({ git: { pr: 218 } })])).toBe(plain + 27);
		expect(tallestCardHeight([node({ git: { branch: "feat/x" } })])).toBe(
			plain + 20,
		);
		expect(tallestCardHeight([node({ children: [node({ id: "c" })] })])).toBe(
			plain + 18,
		);
	});

	it("adds a line when a node's protected tests were corrected", () => {
		const check = { run: ["true"] };
		const corrections = [{ commit: "c".repeat(40), files: [], reason: "typo" }];
		expect(
			tallestCardHeight([node({ check: { ...check, corrections } })]),
		).toBe(tallestCardHeight([node({ check })]) + 15);
	});

	it("reads a link held in legacy metadata, as the card does", () => {
		expect(tallestCardHeight([node({ metadata: { pr: 7 } })])).toBe(
			tallestCardHeight([node({ git: { pr: 7 } })]),
		);
	});

	it("breaks a word longer than a line, and counts wide characters double", () => {
		const oneLine = tallestCardHeight([node()]);
		expect(tallestCardHeight([node({ title: "x".repeat(60) })])).toBe(
			oneLine + 2 * 17,
		);
		expect(tallestCardHeight([node({ title: "漢".repeat(30) })])).toBe(
			oneLine + 2 * 17,
		);
	});

	it("takes the tallest of several nodes", () => {
		expect(
			tallestCardHeight([node(), node({ title: FIVE_LINES }), node()]),
		).toBe(133);
	});
});

describe("selectTallestCardHeight", () => {
	const state = (nodes: RoadmapNode[], statusTick = 0) => ({
		nodeIndex: new Map(nodes.map((n) => [n.id, n])),
		dataKey: "k",
		statusTick,
	});

	it("returns the tallest card of the store's nodes", () => {
		expect(selectTallestCardHeight(state([node({ title: FIVE_LINES })]))).toBe(
			133,
		);
	});

	it("sees an in-place edit once statusTick moves, and not before", () => {
		const n = node();
		const s = state([n]);
		expect(selectTallestCardHeight(s)).toBe(65);
		n.title = FIVE_LINES;
		expect(selectTallestCardHeight(s)).toBe(65);
		expect(selectTallestCardHeight({ ...s, statusTick: 1 })).toBe(133);
	});
});
