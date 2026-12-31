// Three-way merge of a roadmap (browser mode). A tab edits its copy while the
// host's document moves on (an agent tool, another tab, a live event); when a
// host snapshot arrives before the tab's edit was accepted, the tab rebases:
//
//   base   = the host content the tab last knew
//   local  = the tab's content now (base + the user's unsent edits)
//   remote = the snapshot that just arrived
//
// The rules, in the order they apply:
//   1. Fields, per node by id (and for the roadmap's own top-level keys): the
//      side that changed a field keeps it; when both did, local wins.
//   2. Placement (which parent a node sits under): the side that moved a node
//      keeps it there; when both did, local wins.
//   3. Deleting loses to new content: a node one side deleted stays when the
//      other side put something beneath it or moved it elsewhere. Otherwise a
//      delete holds, whichever side made it.
//   4. Order of siblings: local's when the user reordered that list, else
//      remote's; a node only one side has goes next to its neighbour there.
//   5. A status in use stays on the list: when one side took a status off
//      statusConfig and a node carries it after the merge (the other side
//      set it), the entry comes back as base had it. Without this the result
//      is a roadmap no side made and the schema refuses.
//
// Pure: no store, no clock, inputs are never mutated. The result has new node
// objects, but field values (metadata, git, ...) are shared with the inputs.
//
// It lives in core because it needs nothing but the schema types. It is not
// exported from index.ts: "local wins" is the rule of a RoadRaven tab, not a
// promise of the published package. The desktop imports this file by path.

import { jsonEqual } from "./equality.ts";
import type { RoadmapNode, RoadmapSchema } from "./schema.ts";
import { isKnownStatus } from "./statusCategory.ts";

type Fields = Record<string, unknown>;
/** A parent id, or null for the root level. */
type ParentId = string | null;

interface FlatTree {
	node: Map<string, RoadmapNode>;
	parent: Map<string, ParentId>;
	children: Map<ParentId, string[]>;
}

function flatten(roots: RoadmapNode[]): FlatTree {
	const tree: FlatTree = {
		node: new Map(),
		parent: new Map(),
		children: new Map(),
	};
	const walk = (list: RoadmapNode[], parentId: ParentId): void => {
		tree.children.set(
			parentId,
			list.map((n) => n.id),
		);
		for (const n of list) {
			tree.node.set(n.id, n);
			tree.parent.set(n.id, parentId);
			if (n.children) walk(n.children, n.id);
		}
	};
	walk(roots, null);
	return tree;
}

/** Rule 1 for one key: the side that changed it keeps it; local wins a tie.
 *  A side that does not have the object at all has no say. */
function mergedValue(
	key: string,
	base: Fields | undefined,
	local: Fields | undefined,
	remote: Fields | undefined,
): unknown {
	if (!local) return remote?.[key];
	if (!remote) return local[key];
	return jsonEqual(local[key], base?.[key]) ? remote[key] : local[key];
}

/**
 * Rule 1 for one object. Keys keep remote's order (the host writes the file,
 * so its order is the one on disk), then the keys only local has. `placed`
 * holds the keys the caller computes itself (a node's children, the
 * roadmap's nodes); they keep the slot they have in that order.
 */
function mergeFields(
	base: Fields | undefined,
	local: Fields | undefined,
	remote: Fields | undefined,
	placed: Record<string, () => unknown>,
): Fields {
	const out: Fields = {};
	const keys = new Set([
		...Object.keys(remote ?? {}),
		...Object.keys(local ?? {}),
		...Object.keys(placed),
	]);
	for (const key of keys) {
		const value =
			key in placed ? placed[key]() : mergedValue(key, base, local, remote);
		if (value !== undefined) out[key] = value;
	}
	return out;
}

interface Sides {
	b: FlatTree;
	l: FlatTree;
	r: FlatTree;
}

const parentIn = (tree: FlatTree, id: string): ParentId =>
	tree.parent.get(id) ?? null;

/** Deleted by one side as part of deleting an ancestor, not picked itself. */
function isImplicitDelete(id: string, s: Sides, deletedBy: FlatTree): boolean {
	const baseParent = parentIn(s.b, id);
	return baseParent !== null && !deletedBy.node.has(baseParent);
}

interface Placement {
	parent: Map<string, ParentId>;
	alive: Set<string>;
}

/** Where one node stands after both sides' changes. `deletedBy` is set for a
 *  node one side deleted and the other left where it was: it comes back only
 *  with the subtree it belongs to (rule 3). */
interface Standing {
	parent: ParentId;
	alive: boolean;
	deletedBy: FlatTree | null;
}

/** Rule 2 for a node both sides still have. */
function standingInBoth(
	id: string,
	s: Sides,
	localStructure: boolean,
): Standing {
	const local = parentIn(s.l, id);
	const localMoved = !s.b.node.has(id) || local !== parentIn(s.b, id);
	return {
		parent: localMoved || localStructure ? local : parentIn(s.r, id),
		alive: true,
		deletedBy: null,
	};
}

/** A node only local has: local added it, or remote deleted it. It stays
 *  when it is new or the user moved it before remote deleted it. */
function standingInLocal(
	id: string,
	s: Sides,
	localStructure: boolean,
): Standing {
	const parent = parentIn(s.l, id);
	const alive =
		localStructure || !s.b.node.has(id) || parent !== parentIn(s.b, id);
	return { parent, alive, deletedBy: alive ? null : s.r };
}

/** A node only remote has: remote added it, or local deleted it. It stays
 *  when it is new, or remote moved it out of a subtree the user deleted. A
 *  node the user deleted itself stays deleted even if remote moved it. */
function standingInRemote(id: string, s: Sides): Standing {
	const parent = parentIn(s.r, id);
	const movedOut = parent !== parentIn(s.b, id) && isImplicitDelete(id, s, s.l);
	const alive = !s.b.node.has(id) || movedOut;
	return { parent, alive, deletedBy: alive ? null : s.l };
}

function standingOf(id: string, s: Sides, localStructure: boolean): Standing {
	if (!s.r.node.has(id)) return standingInLocal(id, s, localStructure);
	if (!s.l.node.has(id)) return standingInRemote(id, s);
	return standingInBoth(id, s, localStructure);
}

type Undecided = Array<{ id: string; deletedBy: FlatTree }>;

/** A surviving node needs its parent: a deleted container comes back. */
function reviveContainers(p: Placement): boolean {
	let grew = false;
	// A Set visits what is added while it is walked, so one pass climbs all
	// the way up.
	for (const id of p.alive) {
		const parent = p.parent.get(id) ?? null;
		if (parent !== null && p.parent.has(parent) && !p.alive.has(parent)) {
			p.alive.add(parent);
			grew = true;
		}
	}
	return grew;
}

/** The rest of a subtree that came back comes back with it. */
function reviveSubtrees(p: Placement, undecided: Undecided, s: Sides): boolean {
	let grew = false;
	for (const { id, deletedBy } of undecided) {
		const parent = p.parent.get(id) ?? null;
		const parentIsBack = parent !== null && p.alive.has(parent);
		if (
			!p.alive.has(id) &&
			parentIsBack &&
			isImplicitDelete(id, s, deletedBy)
		) {
			p.alive.add(id);
			grew = true;
		}
	}
	return grew;
}

/**
 * Rules 2 and 3: where every surviving node sits. `localStructure` is the
 * fallback when the two sides' moves cannot both hold (A under B on one side,
 * B under A on the other): every node local has stays where local has it.
 */
function place(s: Sides, localStructure: boolean): Placement {
	const placement: Placement = { parent: new Map(), alive: new Set() };
	const undecided: Undecided = [];
	for (const id of new Set([...s.l.node.keys(), ...s.r.node.keys()])) {
		const { parent, alive, deletedBy } = standingOf(id, s, localStructure);
		placement.parent.set(id, parent);
		if (alive) placement.alive.add(id);
		else if (deletedBy) undecided.push({ id, deletedBy });
	}
	// Each revival can make the other possible; stop when neither adds one.
	let grew = true;
	while (grew) {
		const containers = reviveContainers(placement);
		const subtrees = reviveSubtrees(placement, undecided, s);
		grew = containers || subtrees;
	}
	return placement;
}

/** Every surviving node reaches the root level, and there is a root. */
function isTree(p: Placement): boolean {
	// Nodes already known to reach the root level, so each is walked once.
	const rooted = new Set<string>();
	const reachesRoot = (start: string): boolean => {
		const path: string[] = [];
		let id: ParentId = start;
		while (id !== null && !rooted.has(id)) {
			// A node met twice is a cycle; a dead one is a dangling parent.
			if (path.includes(id) || !p.alive.has(id)) return false;
			path.push(id);
			id = p.parent.get(id) ?? null;
		}
		for (const seen of path) rooted.add(seen);
		return true;
	};
	const ids = [...p.alive];
	const hasRoot = ids.some((id) => (p.parent.get(id) ?? null) === null);
	// No root at all is right only when neither side has a node; each side
	// deleting the other's last root must not leave an empty roadmap.
	return ids.every(reachesRoot) && (hasRoot || p.parent.size === 0);
}

/** Whether `list` holds the nodes it shares with `base` in another order. */
function isReordered(list: string[], base: string[]): boolean {
	const shared = list.filter((id) => base.includes(id));
	const before = base.filter((id) => list.includes(id));
	return shared.some((id, i) => id !== before[i]);
}

/** `primary`, plus each node only `secondary` has, after the nearest earlier
 *  sibling it has there (at the front when there is none). */
function weave(primary: string[], secondary: string[]): string[] {
	const out = [...primary];
	secondary.forEach((id, i) => {
		if (out.includes(id)) return;
		let at = 0;
		for (let j = i - 1; j >= 0; j--) {
			const neighbour = out.indexOf(secondary[j]);
			if (neighbour >= 0) {
				at = neighbour + 1;
				break;
			}
		}
		out.splice(at, 0, id);
	});
	return out;
}

/** Rule 4 for the children of `parentId` (null = the root level). */
function orderChildren(parentId: ParentId, s: Sides, p: Placement): string[] {
	const here = (id: string): boolean =>
		p.alive.has(id) && (p.parent.get(id) ?? null) === parentId;
	const local = (s.l.children.get(parentId) ?? []).filter(here);
	const remote = (s.r.children.get(parentId) ?? []).filter(here);
	const base = s.b.children.get(parentId) ?? [];
	return isReordered(local, base) ? weave(local, remote) : weave(remote, local);
}

function buildNodes(parentId: ParentId, s: Sides, p: Placement): RoadmapNode[] {
	return orderChildren(parentId, s, p).map((id) => {
		const local = s.l.node.get(id);
		const remote = s.r.node.get(id);
		const children = buildNodes(id, s, p);
		// An empty list is written only where the node already carried one.
		const keepsEmptyList = (remote ?? local)?.children !== undefined;
		return mergeFields(s.b.node.get(id), local, remote, {
			id: () => id,
			children: () =>
				children.length > 0 || keepsEmptyList ? children : undefined,
		}) as RoadmapNode;
	});
}

function statusesIn(nodes: RoadmapNode[], found: Set<string>): Set<string> {
	for (const node of nodes) {
		found.add(node.status);
		statusesIn(node.children ?? [], found);
	}
	return found;
}

/**
 * Rule 5. Only for a roadmap that still keeps a list of its own: with none
 * (the built-in four apply) there is no list to put an entry back into. The
 * entry returns next to the neighbour it had in base.
 */
function withStatusesInUse(
	merged: RoadmapSchema,
	base: RoadmapSchema,
): RoadmapSchema {
	const list = merged.statusConfig ?? [];
	if (list.length === 0) return merged;
	const inUse = statusesIn(merged.nodes, new Set());
	const lost = (base.statusConfig ?? []).filter(
		(entry) => inUse.has(entry.id) && !isKnownStatus(merged, entry.id),
	);
	if (lost.length === 0) return merged;
	const entries = new Map([...list, ...lost].map((entry) => [entry.id, entry]));
	const baseOrder = (base.statusConfig ?? [])
		.map((entry) => entry.id)
		.filter((id) => entries.has(id));
	const order = weave(
		list.map((entry) => entry.id),
		baseOrder,
	);
	return {
		...merged,
		statusConfig: order.flatMap((id) => entries.get(id) ?? []),
	};
}

/**
 * Merge the tab's unsent edits (`local`) with the host's newer document
 * (`remote`), both descended from `base`. See the rules at the top.
 */
export function merge3(
	base: RoadmapSchema,
	local: RoadmapSchema,
	remote: RoadmapSchema,
): RoadmapSchema {
	const sides: Sides = {
		b: flatten(base.nodes),
		l: flatten(local.nodes),
		r: flatten(remote.nodes),
	};
	let placement = place(sides, false);
	if (!isTree(placement)) placement = place(sides, true);
	const nodes = isTree(placement)
		? buildNodes(null, sides, placement)
		: // Unreachable for well-formed input; local's tree is always a tree.
			local.nodes;
	const merged = mergeFields(base, local, remote, {
		nodes: () => nodes,
		// The host owns the persisted mutation counter.
		revision: () => remote.revision,
	}) as RoadmapSchema;
	return withStatusesInUse(merged, base);
}
