// How two versions of a roadmap differ, as the canvas cares about it (browser
// mode). The store has two kinds of change (roadmapStore.ts): an in-place one
// mutates node objects and bumps statusTick, a structural one rebuilds the
// tree and bumps dataKey. A host snapshot is applied the same way, so a status
// flip from an agent does not re-layout the tree under the user.

import type {
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import { jsonEqual } from "./merge3";

/** Equal as documents. `revision` is the host's mutation counter, not content. */
export function sameContent(
	a: RoadmapSchema | null,
	b: RoadmapSchema | null,
): boolean {
	if (a === null || b === null) return a === b;
	return jsonEqual({ ...a, revision: 0 }, { ...b, revision: 0 });
}

/** Same ids in the same places with the same titles: what treeData is made of
 *  (toTreeDatum), so anything else can change without a new tree. */
function sameShape(
	a: RoadmapNode[] | undefined,
	b: RoadmapNode[] | undefined,
): boolean {
	const left = a ?? [];
	const right = b ?? [];
	return (
		left.length === right.length &&
		left.every(
			(node, i) =>
				node.id === right[i].id &&
				node.title === right[i].title &&
				sameShape(node.children, right[i].children),
		)
	);
}

export type ChangeKind = "none" | "in-place" | "structural";

export function classifyChange(
	current: RoadmapSchema,
	target: RoadmapSchema,
): ChangeKind {
	if (!sameShape(current.nodes, target.nodes)) return "structural";
	return sameContent(current, target) ? "none" : "in-place";
}

/** Make `node` equal `next` in every field but its children. */
function syncFields(node: RoadmapNode, next: RoadmapNode): void {
	const live = node as Record<string, unknown>;
	for (const key of Object.keys(live)) {
		if (key !== "children" && !(key in next)) delete live[key];
	}
	for (const [key, value] of Object.entries(next)) {
		if (key !== "children" && !jsonEqual(live[key], value)) {
			live[key] = structuredClone(value);
		}
	}
}

/**
 * Make every node of `current` equal its counterpart in `target`, mutating
 * the node objects (the store's in-place contract: cards read live values
 * through nodeIndex). Only for two trees of the same shape.
 */
export function syncNodesInPlace(
	current: RoadmapNode[],
	target: RoadmapNode[],
): void {
	current.forEach((node, i) => {
		const next = target[i];
		syncFields(node, next);
		// An empty list and no list draw the same tree but are not the same
		// document; follow the host so the two copies compare equal.
		if (next.children === undefined) delete node.children;
		else node.children ??= [];
		syncNodesInPlace(node.children ?? [], next.children ?? []);
	});
}

/**
 * `target`'s top-level keys around `nodes`. A value that did not change keeps
 * the reference `current` holds: App re-sends the allowlist when statusConfig
 * changes identity, and nothing should re-run for an equal list.
 */
export function withTopLevelOf(
	target: RoadmapSchema,
	current: RoadmapSchema,
	nodes: RoadmapNode[],
): RoadmapSchema {
	const held = current as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(target)) {
		if (key === "nodes") out.nodes = nodes;
		else
			out[key] = jsonEqual(held[key], value)
				? held[key]
				: structuredClone(value);
	}
	return out as RoadmapSchema;
}
