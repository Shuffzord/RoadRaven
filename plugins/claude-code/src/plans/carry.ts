/**
 * A file that cannot be read now and has no text remembered (grown past the
 * size cap before this run): its part of the last view stands in for it.
 */
import type { PlanRoadmap, PlanRoadmapNode } from "./build";
import type { PlanNode, PlanStatus } from "./types";

export interface Carried {
	format: string;
	label: string;
	/** `at`: the node's place among its siblings in the last view. */
	nodes: { at: number; node: PlanNode }[];
	statuses: PlanStatus[];
}

/** The outermost nodes below `nodes` that came from one of the files. */
const from = (
	nodes: PlanRoadmapNode[],
	paths: Set<string>,
): { at: number; node: PlanRoadmapNode }[] =>
	nodes.flatMap((node, at) =>
		paths.has(node.metadata?.source ?? "")
			? [{ at, node }]
			: from(node.children ?? [], paths),
	);

const asRead = (node: PlanRoadmapNode): PlanNode => ({
	title: node.title,
	status: node.status,
	type: node.type,
	notes: node.notes,
	key: node.metadata?.key,
	stableKey: node.metadata?.stableKey,
	source: node.metadata?.source,
	children: node.children?.map(asRead),
});

export function carriedOver(
	previous: PlanRoadmap | null,
	lost: string[],
): Carried[] {
	const paths = new Set(lost);
	const groups = previous?.nodes[0]?.children ?? [];
	return groups.flatMap((group) => {
		const format = group.metadata?.stableKey?.replace(/^format:/, "");
		const nodes = from(group.children ?? [], paths).map(({ at, node }) => ({
			at,
			node: asRead(node),
		}));
		if (!format || nodes.length === 0) return [];
		const statuses = previous?.statusConfig ?? [];
		return [{ format, label: group.title, nodes, statuses }];
	});
}
