// Equality of JSON values, and of two roadmaps as documents. Pure. Not
// exported from index.ts, for the same reason as merge3.ts; the desktop
// imports this file by path.

import type { RoadmapSchema } from "./schema.ts";

/** JSON equality. Key order does not matter; an `undefined` value is a
 *  missing key, which is how the wire and the file see it. */
export function jsonEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	if (Array.isArray(a)) {
		const other = b as unknown[];
		return (
			a.length === other.length && a.every((v, i) => jsonEqual(v, other[i]))
		);
	}
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
		if (!jsonEqual(left[key], right[key])) return false;
	}
	return true;
}

/** Equal as documents. `revision` is the host's mutation counter, not content. */
export function sameContent(
	a: RoadmapSchema | null,
	b: RoadmapSchema | null,
): boolean {
	if (a === null || b === null) return a === b;
	return jsonEqual({ ...a, revision: 0 }, { ...b, revision: 0 });
}
