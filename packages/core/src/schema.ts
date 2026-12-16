import { z } from "zod";
import { isKnownStatus, STATUS_CATEGORIES } from "./statusCategory.ts";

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

/**
 * Write-side check for a NEW statusConfig (createRoadmap, the app's editors):
 * every id other than the four built-in ones must name its category.
 */
export const NewStatusConfigSchema = z
	.array(StatusConfigSchema)
	.superRefine((entries, ctx) => {
		entries.forEach((entry, i) => {
			// isKnownStatus with no config = one of the four built-in ids.
			if (entry.category === undefined && !isKnownStatus({}, entry.id)) {
				ctx.addIssue({
					code: "custom",
					path: [i, "category"],
					message: `Status "${entry.id}" needs a category: one of ${STATUS_CATEGORIES.join(", ")}`,
				});
			}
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
