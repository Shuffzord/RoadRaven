/**
 * Node identity across re-reads. The previous output is the only memory: each
 * new tree is matched against it, and a matched node keeps its id. Passes run
 * from the surest evidence to the weakest.
 */
import { createHash } from "node:crypto";
import type { PlanNode } from "./types";

export interface PreviousNode {
	id: string;
	title: string;
	children?: PreviousNode[];
	metadata?: { key?: string; stableKey?: string };
}

interface Entry<T> {
	node: T;
	parent: Entry<T> | null;
	index: number;
	title: string;
	stableKey?: string;
	key?: string;
	children: Entry<T>[];
	words?: Set<string>;
	match?: Entry<unknown>;
}

const TITLE_LIMIT = 300;

/** A title as the tree shows it, which is all a later read has to compare. */
export const shownTitle = (title: string) =>
	title.trim().slice(0, TITLE_LIMIT).trimEnd() || "(untitled)";

const normalize = (title: string) =>
	shownTitle(title)
		.toLowerCase()
		.replace(/[*_`~]/g, "")
		.replace(/\s+/g, " ")
		.trim();

function index<T extends { title: string; children?: T[] }>(
	nodes: T[],
	keys: (node: T) => { key?: string; stableKey?: string },
	parent: Entry<T> | null,
	all: Entry<T>[],
): Entry<T>[] {
	return nodes.map((node, i) => {
		const entry: Entry<T> = {
			node,
			parent,
			index: i,
			title: normalize(node.title),
			...keys(node),
			children: [],
		};
		all.push(entry);
		entry.children = index(node.children ?? [], keys, entry, all);
		return entry;
	});
}

function words(title: string): Set<string> {
	return new Set(title.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}

/** Dice overlap of the words of two titles, 0..1. */
function similarity(a: Entry<unknown>, b: Entry<unknown>): number {
	a.words ??= words(a.title);
	b.words ??= words(b.title);
	const x = a.words;
	const y = b.words;
	if (x.size === 0 || y.size === 0) return 0;
	let shared = 0;
	for (const w of x) if (y.has(w)) shared++;
	return (2 * shared) / (x.size + y.size);
}

type Next = Entry<PlanNode>;
type Prev = Entry<PreviousNode>;

const link = (a: Next, b: Prev) => {
	a.match = b;
	b.match = a;
};

/** Same parent means: both at the root, or the parents are already matched. */
const sameParent = (a: Next, b: Prev) =>
	a.parent ? a.parent.match === b.parent : b.parent === null;

/** The unmatched previous nodes, by signature, in document order. */
function bucketsOf(
	previous: Prev[],
	signature: (e: Prev) => string | undefined,
): Map<string, Prev[]> {
	const buckets = new Map<string, Prev[]>();
	for (const b of previous.filter((p) => !p.match)) {
		const s = signature(b);
		if (s === undefined) continue;
		buckets.set(s, [...(buckets.get(s) ?? []), b]);
	}
	return buckets;
}

/** Pair unmatched nodes that share a signature, in document order. */
function pass(
	next: Next[],
	previous: Prev[],
	signature: (e: Next | Prev) => string | undefined,
	accept: (a: Next, b: Prev) => boolean,
): void {
	const buckets = bucketsOf(previous, signature);
	for (const a of next.filter((n) => !n.match)) {
		const bucket = buckets.get(signature(a) as string);
		const found = bucket?.find((b) => !b.match && accept(a, b));
		if (found) link(a, found);
	}
}

/** The previous nodes under the node's parent, or the previous roots. */
const oldSiblingsOf = (a: Next, previous: Prev[]): Prev[] =>
	a.parent
		? ((a.parent.match as Prev | undefined)?.children ?? [])
		: previous.filter((b) => b.parent === null);

/** The unmatched candidate whose words are most like the title, at least half. */
function mostAlike(of: Next, candidates: Prev[]): Prev | undefined {
	let best: Prev | undefined;
	let score = 0.5;
	for (const b of candidates.filter((c) => !c.match)) {
		const s = similarity(of, b);
		if (s < score) continue;
		best = b;
		score = s;
	}
	return best;
}

/** Title comparisons one pass may make: past it, rewritten lines are new ones. */
const COMPARE_LIMIT = 1_000_000;

/** Reworded titles: the most similar unmatched sibling. */
function rewordedPass(next: Next[], previous: Prev[]): void {
	let left = COMPARE_LIMIT;
	for (const a of next.filter((n) => !n.match)) {
		const siblings = oldSiblingsOf(a, previous);
		left -= siblings.length;
		if (left < 0) return;
		const best = mostAlike(a, siblings);
		if (best) link(a, best);
	}
}

const MOVED_ALIKE = 0.7;

/** Reworded and moved at once: a leaf with one clear, close match anywhere. */
function movedAndRewordedPass(next: Next[], previous: Prev[]): void {
	const lost = previous.filter((b) => !b.match && b.children.length === 0);
	const found = next.filter((a) => !a.match && a.children.length === 0);
	if (lost.length * found.length > COMPARE_LIMIT) return;
	for (const a of found) {
		const close = lost.filter(
			(b) => !b.match && similarity(a, b) >= MOVED_ALIKE,
		);
		if (close.length === 1) link(a, close[0]);
	}
}

/** Where the node's old self would sit: just after its older neighbour's. */
function expectedIndex(before: Next | undefined): number {
	if (!before) return 0;
	const old = before.match as Prev | undefined;
	return old ? old.index + 1 : -1;
}

/** A line rewritten in place: same parent, same position between the same neighbours. */
function positionPass(next: Next[], previous: Prev[]): void {
	const roots = next.filter((n) => n.parent === null);
	for (const a of next.filter((n) => !n.match)) {
		const siblings = a.parent ? a.parent.children : roots;
		const old = oldSiblingsOf(a, previous);
		const at = expectedIndex(siblings[a.index - 1]);
		const b = old[at];
		if (!b || b.match) continue;
		if (siblings[a.index + 1]?.match === old[at + 1]) link(a, b);
	}
}

function uuidFrom(seed: string): string {
	const h = createHash("sha1").update(seed).digest("hex");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The id of every node of `nodes`, keeping the previous id of each node it matches. */
export function assignIds(
	nodes: PlanNode[],
	previous: PreviousNode[],
): Map<PlanNode, string> {
	const next: Next[] = [];
	const old: Prev[] = [];
	index(nodes, (n) => ({ key: n.key, stableKey: n.stableKey }), null, next);
	index(previous, (n) => n.metadata ?? {}, null, old);

	const stable = (e: Next | Prev) => e.stableKey;
	const keyTitle = (e: Next | Prev) =>
		e.key === undefined ? undefined : `${e.key}\n${e.title}`;
	const title = (e: Next | Prev) => e.title;
	const key = (e: Next | Prev) => e.key;
	// Parents are listed before children, so one pass settles a whole branch.
	pass(next, old, stable, (a, b) => sameParent(a, b) && a.title === b.title);
	pass(next, old, stable, sameParent);
	pass(next, old, keyTitle, sameParent);
	pass(next, old, title, sameParent);
	// Moved elsewhere: the same id or the same words under another parent.
	pass(next, old, stable, (a, b) => a.title === b.title);
	// Retitled and moved at once: the guaranteed id still names it.
	pass(next, old, stable, () => true);
	pass(next, old, keyTitle, () => true);
	pass(next, old, title, () => true);
	pass(next, old, key, (a, b) => sameParent(a, b) && similarity(a, b) > 0.2);
	rewordedPass(next, old);
	movedAndRewordedPass(next, old);
	positionPass(next, old);

	const ids = new Map<PlanNode, string>();
	const used = new Set(old.map((b) => b.node.id));
	/** The next number to try for a seed, so twins are not rehashed one by one. */
	const tried = new Map<string, number>();
	for (const a of next) {
		const carried = (a.match as Prev | undefined)?.node.id;
		if (carried) {
			ids.set(a.node, carried);
			continue;
		}
		// A new node's id comes from where it is and what it is called, so one
		// that leaves and comes back gets the same id again.
		const parentId = a.parent ? ids.get(a.parent.node) : "";
		const seed = `${parentId}\n${a.stableKey ?? a.title}`;
		let n = tried.get(seed) ?? 1;
		let id = uuidFrom(n === 1 ? seed : `${seed}\n${n}`);
		while (used.has(id)) id = uuidFrom(`${seed}\n${++n}`);
		tried.set(seed, n + 1);
		used.add(id);
		ids.set(a.node, id);
	}
	return ids;
}
