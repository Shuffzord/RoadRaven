import {
	NewStatusConfigSchema,
	type RoadmapNode,
	type RoadmapSchema,
	StatusConfigSchema,
	type StatusListProblem,
} from "../../../../../packages/core/src/schema";
import { isDeclaredStatus } from "../../../../../packages/core/src/statusCategory";
import { COLOR_VALUE_PATTERN } from "../../../../../shared/themeSchema";

/**
 * The status list window's Save check (st-editor): the text area's JSON
 * becomes the roadmap's new statusConfig, or one plain sentence says the
 * first thing wrong with it. Pure: no React, no store.
 */

type StatusList = NonNullable<RoadmapSchema["statusConfig"]>;

export type StatusListParse =
	| { ok: true; list: StatusList }
	| { ok: false; message: string };

export const STATUS_LIST_MESSAGES = {
	notJson:
		"The text is not valid JSON: look for a missing comma, quote or bracket.",
	notArray: "The text must be one list in square brackets: [ ... ].",
	noOpen:
		'At least one status needs the category "open": a new node starts with the first one.',
} as const;

export function entryShapeMessage(position: number): string {
	return `Entry ${position} needs an "id" and a "label", both written as text in quotes.`;
}

/** The keys a status entry may have, from core's entry schema. */
const ENTRY_KEYS = Object.keys(StatusConfigSchema.shape);

export function unknownKeyMessage(position: number, key: string): string {
	const keys = `${ENTRY_KEYS.slice(0, -1).join(", ")} and ${ENTRY_KEYS[ENTRY_KEYS.length - 1]}`;
	return `Entry ${position} has "${key}", which the app does not know: an entry may have ${keys}.`;
}

export function categoryMessage(id: string): string {
	return `Status "${id}" needs a category: open, active, waiting or done.`;
}

export function duplicateIdMessage(id: string): string {
	return `The id "${id}" is in the list more than once: each status needs its own id.`;
}

export function idCharacterMessage(id: string): string {
	return `The id "${id}" has a "|" or a ",", which an id cannot hold.`;
}

export function inUseMessage(id: string, count: number): string {
	const nodes = count === 1 ? "1 node uses" : `${count} nodes use`;
	return `${nodes} the status "${id}": keep it in the list or give those nodes another status first.`;
}

export function colorMessage(id: string): string {
	return `The color of "${id}" must be written #rrggbb, rgb(r, g, b) or rgba(r, g, b, a).`;
}

const fail = (message: string): StatusListParse => ({ ok: false, message });

function parseJson(text: string): { value: unknown } | null {
	try {
		return { value: JSON.parse(text) };
	} catch {
		return null;
	}
}

/** A problem from core's list rules (statusListProblem) as a sentence. */
function problemMessage(problem: StatusListProblem): string {
	switch (problem.rule) {
		case "unknown-key":
			return unknownKeyMessage(problem.index + 1, problem.key);
		case "category":
			return categoryMessage(problem.id);
		case "id-character":
			return idCharacterMessage(problem.id);
		case "duplicate-id":
			return duplicateIdMessage(problem.id);
		case "no-open":
			return STATUS_LIST_MESSAGES.noOpen;
	}
}

/** An entry's shape issue (path [index, field]) as a sentence. */
function shapeMessage(path: readonly PropertyKey[], value: unknown[]): string {
	const [index, field] = path;
	const id = String((value[Number(index)] as { id?: unknown } | null)?.id);
	if (field === "category") return categoryMessage(id);
	if (field === "color") return colorMessage(id);
	return entryShapeMessage(Number(index) + 1);
}

/** Core's write check, its first issue put as a sentence. */
function checkEntries(value: unknown[]): StatusListParse {
	const parsed = NewStatusConfigSchema.safeParse(value);
	if (parsed.success) return { ok: true, list: parsed.data };
	const [issue] = parsed.error.issues;
	if (issue.code === "custom" && issue.params)
		return fail(problemMessage(issue.params as StatusListProblem));
	return fail(shapeMessage(issue.path, value));
}

function countStatuses(
	nodes: readonly RoadmapNode[],
	counts = new Map<string, number>(),
): Map<string, number> {
	for (const node of nodes) {
		counts.set(node.status, (counts.get(node.status) ?? 0) + 1);
		countStatuses(node.children ?? [], counts);
	}
	return counts;
}

function inUseProblem(
	list: StatusList,
	nodes: readonly RoadmapNode[],
): string | null {
	for (const [id, count] of countStatuses(nodes)) {
		if (!isDeclaredStatus({ statusConfig: list }, id))
			return inUseMessage(id, count);
	}
	return null;
}

function listProblem(
	list: StatusList,
	nodes: readonly RoadmapNode[],
): string | null {
	const badColor = list.find(
		(e) => e.color !== undefined && !COLOR_VALUE_PATTERN.test(e.color),
	);
	return (
		inUseProblem(list, nodes) ?? (badColor ? colorMessage(badColor.id) : null)
	);
}

/**
 * Read the window's text as a status list for this roadmap. An empty list is
 * valid: it puts the roadmap back on the four built-in statuses.
 */
export function parseStatusListText(
	text: string,
	schema: Pick<RoadmapSchema, "nodes">,
): StatusListParse {
	const json = parseJson(text);
	if (!json) return fail(STATUS_LIST_MESSAGES.notJson);
	if (!Array.isArray(json.value)) return fail(STATUS_LIST_MESSAGES.notArray);
	const entries = checkEntries(json.value);
	if (!entries.ok) return entries;
	const problem = listProblem(entries.list, schema.nodes);
	return problem ? fail(problem) : entries;
}
