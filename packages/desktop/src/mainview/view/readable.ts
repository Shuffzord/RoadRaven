import { flushSync } from "react-dom";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import { parentIds } from "../lib/collapseTree";
import { useFileViewStore } from "../store/fileViewStore";
import { useRoadmapStore } from "../store/roadmapStore";

/** The least zoom that counts as readable: a card's title is 6 px high then. */
const READABLE_ZOOM = 0.45;

/** Every card with children at `depth` (the root is 0) and below it. */
export const foldedBelow = (
	depth: number,
	nodes: readonly RoadmapNode[],
): string[] =>
	depth === 0
		? parentIds(nodes)
		: nodes.flatMap((node) => foldedBelow(depth - 1, node.children ?? []));

/** Changes what is drawn, and then puts all of it in view. */
export function changeAndFit(change: () => void): void {
	flushSync(change);
	flushSync(useRoadmapStore.getState().fitView);
}

/**
 * Opens the tree as deep as its cards can still be read when all of them are
 * in view, and always the root's own children. Each depth is really drawn and
 * fitted, before the browser paints. Every card below is folded too, so that
 * each click opens one more level. Answers how many levels are open, or null
 * when that is all of them.
 */
export function openToReadable(nodes: readonly RoadmapNode[]): number | null {
	const { collapseAll, expandAll } = useFileViewStore.getState();
	const zoomAt = (depth: number): number => {
		changeAndFit(() => collapseAll(foldedBelow(depth, nodes)));
		return useRoadmapStore.getState().zoomLevel;
	};
	let depth = 1;
	zoomAt(depth);
	while (foldedBelow(depth, nodes).length > 0) {
		if (zoomAt(depth + 1) < READABLE_ZOOM) {
			zoomAt(depth);
			return depth + 1;
		}
		depth++;
	}
	flushSync(expandAll);
	return null;
}
