import { z } from "zod";
import { NodeCheckFieldSchema } from "./check.ts";
import {
	categoryOf,
	isKnownStatus,
	STATUS_CATEGORIES,
} from "./statusCategory.ts";

/**
 * The four built-in status ids. A node's status is no longer limited to these
 * (see RoadmapSchemaSchema); kept for code that still works with the four.
 */
export const NodeStatusSchema = z.enum([
	"not-started",
	"in-progress",
	"completed",
	"blocked",
]);

export const StatusCategorySchema = z.enum(STATUS_CATEGORIES);

/**
 * Status configuration entry — user-defined label, optional color, and the
 * category the app reasons with. Optional here so every file written before
 * categories still loads (categoryOf reads a missing one as built-in or open).
 */
export const StatusConfigSchema = z.object({
	id: z.string(),
	label: z.string(),
	color: z.string().optional(),
	category: StatusCategorySchema.optional(),
});

/** The rules of a new status list, by name (statusListProblem). */
export const STATUS_LIST_RULE = {
	category: "category",
	unknownKey: "unknown-key",
	idCharacter: "id-character",
	duplicateId: "duplicate-id",
	noOpen: "no-open",
} as const;

/** The first thing wrong with a new status list; index is the entry's 0-based position. */
export type StatusListProblem =
	| {
			rule: "category" | "id-character" | "duplicate-id";
			index: number;
			id: string;
	  }
	| { rule: "unknown-key"; index: number; key: string }
	| { rule: "no-open" };

/** A status entry as the write check reads it: unknown keys kept, so a rule can see them. */
const NewStatusEntrySchema = StatusConfigSchema.loose();
type NewStatusEntry = z.infer<typeof NewStatusEntrySchema>;
type Entries = readonly NewStatusEntry[];

/** The keys a status entry may have. */
const ENTRY_KEYS = Object.keys(StatusConfigSchema.shape);

function unknownKeyProblem(entries: Entries): StatusListProblem | null {
	for (const [index, entry] of entries.entries()) {
		const key = Object.keys(entry).find((k) => !ENTRY_KEYS.includes(k));
		if (key !== undefined) return { rule: "unknown-key", index, key };
	}
	return null;
}

function categoryProblem(entries: Entries): StatusListProblem | null {
	// isKnownStatus with no config = one of the four built-in ids.
	const index = entries.findIndex(
		(e) => e.category === undefined && !isKnownStatus({}, e.id),
	);
	return index < 0 ? null : { rule: "category", index, id: entries[index].id };
}

// They separate the ids in the "unknown status" message.
const ID_SEPARATORS = /[|,]/;

function idCharacterProblem(entries: Entries): StatusListProblem | null {
	const index = entries.findIndex((e) => ID_SEPARATORS.test(e.id));
	return index < 0
		? null
		: { rule: "id-character", index, id: entries[index].id };
}

function duplicateIdProblem(entries: Entries): StatusListProblem | null {
	const index = entries.findIndex(
		(e, i) => entries.findIndex((f) => f.id === e.id) < i,
	);
	return index < 0
		? null
		: { rule: "duplicate-id", index, id: entries[index].id };
}

function noOpenProblem(entries: Entries): StatusListProblem | null {
	// An empty list means the built-in four, which have an open status.
	if (entries.length === 0) return null;
	const schema = { statusConfig: entries };
	const hasOpen = entries.some((e) => categoryOf(schema, e.id) === "open");
	return hasOpen ? null : { rule: "no-open" };
}

const RULE_CHECKS = [
	unknownKeyProblem,
	categoryProblem,
	idCharacterProblem,
	duplicateIdProblem,
	noOpenProblem,
];

/**
 * The rules of a NEW status list (createRoadmap, the app's editor), in one
 * place: the first problem as data, or null. Loading never asks: a file that
 * breaks them still opens (StatusConfigSchema, RoadmapSchemaSchema).
 */
export function statusListProblem(entries: Entries): StatusListProblem | null {
	for (const check of RULE_CHECKS) {
		const problem = check(entries);
		if (problem) return problem;
	}
	return null;
}

/** The sentence an agent gets for a problem (createRoadmap hands it on). */
export function statusListProblemMessage(problem: StatusListProblem): string {
	switch (problem.rule) {
		case "category":
			return `Status "${problem.id}" needs a category: one of ${STATUS_CATEGORIES.join(", ")}`;
		case "unknown-key":
			return `Status entry ${problem.index + 1} has the key "${problem.key}", which a status does not have: use only ${ENTRY_KEYS.join(", ")}`;
		case "id-character":
			return `Status id "${problem.id}" contains "|" or ",": an id cannot hold either`;
		case "duplicate-id":
			return `Status id "${problem.id}" is in statusConfig more than once: give each status its own id`;
		case "no-open":
			return 'statusConfig has no status in category "open": add one, since a new node starts with the first open status (an empty list means the built-in four)';
	}
}

/** Where in the list the problem sits, as an issue path. */
function problemPath(problem: StatusListProblem): (string | number)[] {
	if (problem.rule === "no-open") return [];
	if (problem.rule === "unknown-key") return [problem.index, problem.key];
	if (problem.rule === "category") return [problem.index, "category"];
	return [problem.index, "id"];
}

/** All the rules in one line, for an agent whose status list was refused. */
export const NEW_STATUS_CONFIG_HINT = `Each entry has id and label, and may have color and category, no other key. An id other than not-started, in-progress, completed or blocked needs a category: ${STATUS_CATEGORIES.join(", ")}. Each id is used once and holds no "|" or ",". At least one status is in category "open"; an empty list means the built-in four.`;

/**
 * Write-side check for a NEW statusConfig (createRoadmap, the app's editor):
 * the entry shape, then statusListProblem, reported as the issue (its data in
 * params).
 */
export const NewStatusConfigSchema = z
	.array(NewStatusEntrySchema)
	.superRefine((entries, ctx) => {
		const problem = statusListProblem(entries);
		if (!problem) return;
		ctx.addIssue({
			code: "custom",
			path: problemPath(problem),
			message: statusListProblemMessage(problem),
			params: problem,
		});
	});

/**
 * Type configuration entry — user-defined node type label.
 */
export const TypeConfigSchema = z.object({
	id: z.string(),
	label: z.string(),
});

/**
 * Link from a node to its branch, pull request and last verified commit.
 */
export const GitLinkSchema = z.object({
	// "owner/name": the repository the pull request belongs to.
	repo: z
		.string()
		.regex(/^[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9._-]+$/)
		.optional(),
	branch: z.string().regex(/^\S+$/).optional(),
	pr: z.number().int().positive().optional(),
	// The commit last verified by a reviewer, not the pull request's head.
	head: z
		.string()
		.regex(/^[0-9a-fA-F]{7,40}$/)
		.optional(),
	// Last status change made by GitHub sync.
	auto: z
		.object({ at: z.string().datetime(), from: z.string(), to: z.string() })
		.optional(),
});

/**
 * Single roadmap node with recursive children via Zod v4 getter pattern.
 * Uses `get children()` for lazy recursive reference (Pitfall 6 avoided: import from "zod" not "zod/v4").
 */
// v0.7 Phase 4: node ids are UUIDs or caller-supplied slugs (agent-created,
// identity-stable across recreation). One regex covers both — UUIDs are hex +
// hyphens, 36 chars ≤ 64. Must stay in sync with CallerNodeId in
// agentToolSchemas.ts and the plugin's schemas.ts; the save/load gates
// (saveFileHandler, loadFile) validate against THIS schema, so a stricter id
// here than at the tool layer makes slug-id nodes unsaveable.
export const NodeIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);

export const RoadmapNodeSchema = z.object({
	id: NodeIdSchema,
	title: z.string().min(1),
	// Any id of the roadmap's statuses: RoadmapSchemaSchema checks it, since a
	// node alone cannot see the roadmap's statusConfig.
	status: z.string(),
	type: z.string().optional(),
	notes: z.string().optional(),
	createdAt: z.string().datetime().optional(),
	updatedAt: z.string().datetime().optional(),
	metadata: z.record(z.string(), z.unknown()).optional(),
	git: GitLinkSchema.optional(),
	check: NodeCheckFieldSchema.optional(),
	plugin: z.unknown().optional(),
	subscribe: z.unknown().optional(),
	get children() {
		return z.array(RoadmapNodeSchema).optional();
	},
	$ref: z.string().optional(),
});

type NodeWithStatus = { status: string; children?: NodeWithStatus[] };

/**
 * Top-level roadmap schema — the shape of a `.roadmap.json` file.
 */
export const RoadmapSchemaSchema = z
	.object({
		version: z.string(),
		title: z.string(),
		// Persisted document mutation counter. Files written before v0.7 may omit it;
		// the desktop store keeps its agent optimistic-lock token separately.
		revision: z.number().int().min(1).optional(),
		// Deprecated (v0.8.3 Phase 4, A3): per-file theme overrides never shipped —
		// `statusConfig[].color` is the per-status colour, themes are user files.
		// Kept as an opaque optional key so a file written with one still parses
		// and round-trips; nothing reads it.
		themeConfig: z.unknown().optional(),
		statusConfig: z.array(StatusConfigSchema).optional(),
		typeConfig: z.array(TypeConfigSchema).optional(),
		nodes: z.array(RoadmapNodeSchema),
	})
	.superRefine((doc, ctx) => {
		const check = (node: NodeWithStatus, path: (string | number)[]) => {
			if (!isKnownStatus(doc, node.status)) {
				ctx.addIssue({
					code: "custom",
					path: [...path, "status"],
					message: `Status "${node.status}" of node ${path.join(".")} is not in this roadmap's statusConfig`,
				});
			}
			node.children?.forEach((child, i) => {
				check(child, [...path, "children", i]);
			});
		};
		doc.nodes.forEach((node, i) => {
			check(node, ["nodes", i]);
		});
	});

// Inferred TypeScript types from Zod schemas
export type RoadmapNode = z.infer<typeof RoadmapNodeSchema>;
export type RoadmapSchema = z.infer<typeof RoadmapSchemaSchema>;
export type NodeStatus = z.infer<typeof NodeStatusSchema>;
export type StatusConfig = z.infer<typeof StatusConfigSchema>;
export type TypeConfig = z.infer<typeof TypeConfigSchema>;
export type GitLink = z.infer<typeof GitLinkSchema>;
