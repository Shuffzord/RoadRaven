/**
 * Progress-line math for an in-progress node card (v0.8.4 Phase 1).
 * Store-free: the card feeds it children, the roadmap and ages read from the
 * store.
 */

import { isDone } from "../../../../../packages/core/src/statusCategory";

type StatusSource = Parameters<typeof isDone>[0];

/**
 * Number of direct children whose status is in the `done` category of the
 * roadmap. Without a roadmap the built-in four decide (`completed`).
 */
export function countDone(
	children: readonly { status: string }[],
	schema: StatusSource = {},
): number {
	return children.filter((c) => isDone(schema, c.status)).length;
}

/** `Xs ago` under a minute, then whole minutes (`Xm ago`), floored. */
export function formatAge(ms: number): string {
	const seconds = Math.floor(ms / 1000);
	return seconds < 60 ? `${seconds}s ago` : `${Math.floor(seconds / 60)}m ago`;
}
