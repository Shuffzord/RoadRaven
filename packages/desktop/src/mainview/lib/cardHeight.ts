/**
 * How tall the tallest card of a roadmap is drawn, estimated from its content.
 *
 * A card grows with its title (which wraps, unclamped), a branch / pull
 * request line, a proof line and a parent's progress line. The tree layout gave every card
 * a fixed 100px slot, so cards with long titles ran into their siblings (LR)
 * or their children (TB). `treeLayoutFor` takes this height as the slot.
 *
 * Estimated from the data, not measured from the DOM: the figure is then the
 * same whether or not a card is mounted (collapsed subtrees), and costs the
 * canvas no layout read. The constants are the card's own CSS
 * (RoadmapNode.tsx, NodeGitChip.tsx, NodeProofBadge.tsx), checked against rendered cards in
 * tests/ui/canvas-comfort.spec.ts ("tall cards").
 */

import { checkOf } from "../../../../../packages/core/src/check";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import { useUiStore } from "../store/uiStore";

/** Padding, border, the title's margin and the status row. */
const CHROME_HEIGHT = 48;
/** 13px at line-height 1.3. */
const TITLE_LINE_HEIGHT = 17;
/** Characters of ordinary text on one title line, on the safe side. */
const TITLE_LINE_CHARS = 25;
const PROGRESS_LINE_HEIGHT = 18;
const PROOF_LINE_HEIGHT = 19;
const CORRECTED_LINE_HEIGHT = 15;
const PULL_REQUEST_LINE_HEIGHT = 27;
const BRANCH_LINE_HEIGHT = 20;

/** East Asian wide characters take about two Latin ones. */
function textWidth(text: string): number {
	let width = 0;
	for (const char of text) {
		width += (char.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1;
	}
	return width;
}

/** Greedy word wrap, as the browser does it; an overlong word is broken. */
function titleLines(title: string): number {
	let lines = 1;
	let used = 0;
	for (const word of title.split(/\s+/)) {
		const width = textWidth(word);
		if (used > 0 && used + 1 + width > TITLE_LINE_CHARS) {
			lines += 1;
			used = 0;
		}
		used += (used > 0 ? 1 : 0) + width;
		if (used > TITLE_LINE_CHARS) {
			lines += Math.ceil(used / TITLE_LINE_CHARS) - 1;
			used = used % TITLE_LINE_CHARS || TITLE_LINE_CHARS;
		}
	}
	return lines;
}

function gitLineHeight(node: RoadmapNode): number {
	// Most nodes have neither: skip the legacy parse (as NodeGitChip does).
	const link = node.git || node.metadata ? readGitLink(node) : undefined;
	if (link?.pr) return PULL_REQUEST_LINE_HEIGHT;
	return link?.branch ? BRANCH_LINE_HEIGHT : 0;
}

/**
 * A node with a check has a proof line, and one more when its tests were
 * corrected. In a roadmap that uses checks a leaf
 * without one can get "Done, not checked".
 */
function proofLineHeight(node: RoadmapNode, usesChecks: boolean): number {
	if (checkOf(node)?.corrections)
		return PROOF_LINE_HEIGHT + CORRECTED_LINE_HEIGHT;
	const canShow = checkOf(node) || (usesChecks && !node.children?.length);
	return canShow ? PROOF_LINE_HEIGHT : 0;
}

function cardHeight(node: RoadmapNode, usesChecks: boolean): number {
	return (
		CHROME_HEIGHT +
		titleLines(node.title) * TITLE_LINE_HEIGHT +
		gitLineHeight(node) +
		proofLineHeight(node, usesChecks) +
		(node.children?.length ? PROGRESS_LINE_HEIGHT : 0)
	);
}

/**
 * On a shared roadmap the proof line says who recorded the result: one line
 * more, and a gap under it (view/view.css).
 */
function sharedExtra(nodes: Iterable<RoadmapNode>): number {
	if (!useUiStore.getState().readOnly) return 0;
	return [...nodes].some((node) => checkOf(node)) ? 21 : 0;
}

/** The tallest card among `nodes`; 0 for none. */
export function tallestCardHeight(nodes: Iterable<RoadmapNode>): number {
	const all = [...nodes];
	const usesChecks = all.some((node) => checkOf(node));
	return all.reduce(
		(tallest, node) => Math.max(tallest, cardHeight(node, usesChecks)),
		0,
	);
}

let cached: {
	nodeIndex: unknown;
	dataKey: string;
	statusTick: number;
	height: number;
} | null = null;

/**
 * Store selector for the canvas. Walks the nodes only when the tree or one
 * of its nodes changed (dataKey / statusTick), and returns a number, so a
 * subscriber re-renders only when the height itself changes.
 */
export function selectTallestCardHeight(state: {
	nodeIndex: ReadonlyMap<string, RoadmapNode>;
	dataKey: string;
	statusTick: number;
}): number {
	if (
		cached?.nodeIndex !== state.nodeIndex ||
		cached.dataKey !== state.dataKey ||
		cached.statusTick !== state.statusTick
	) {
		cached = {
			nodeIndex: state.nodeIndex,
			dataKey: state.dataKey,
			statusTick: state.statusTick,
			height:
				tallestCardHeight(state.nodeIndex.values()) +
				sharedExtra(state.nodeIndex.values()),
		};
	}
	return cached.height;
}
