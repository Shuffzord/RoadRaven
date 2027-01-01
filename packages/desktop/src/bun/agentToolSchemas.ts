// WR-01 (Phase 6 06-REVIEW): per-tool input validation on the Bun side.
//
// `AgentRequestSchema` (eventSchema.ts) only checks the WS-frame envelope —
// `params` is z.record(z.string(), z.unknown()), so any direct WS client (or
// non-Claude-Code MCP plugin) can send malformed arg shapes. The renderer
// dispatcher (agentRpcHandler.ts) then does unsafe casts (`args.nodeId as
// string`, `args.patch as Record<string, unknown | null>`, etc.). Reported
// failure modes:
//   - updateNodeMetadata({patch: 42}) → Object.entries(42) returns [], no-op
//     silently; the agent thinks the call succeeded.
//   - updateNodeMetadata({patch: null}) → TypeError → caught as internal_error
//     with no actionable code.
//   - moveNode({position: "first"}) → splice(NaN, 0, ...) silently inserts at
//     index 0 — wrong placement, no error.
//
// Fix: validate per-tool input AT THE BUN BOUNDARY before forwarding to the
// renderer. The schemas here mirror plugins/claude-code/src/tools/schemas.ts
// but use permissive node-id strings (NOT .uuid()) consistent with
// eventSchema.ts §2.1 — Phase 4 settled on permissive ids so user-authored
// schemas with non-UUID ids still load.
//
// IMPORTANT: keep these in sync with plugins/claude-code/src/tools/schemas.ts.
// If/when a shared module appears (e.g. exposed via @roadraven/core), this
// duplication should fold into it; for now the workspace-cross-dep cost is
// not worth it (the plugin publishes independently and the desktop must not
// depend on plugin internals).

import { z } from "zod";
import {
	CorrectionReasonSchema,
	NewNodeCheckSchema,
} from "../../../../packages/core/src/check";
import {
	NewStatusConfigSchema,
	StatusCategorySchema,
	TypeConfigSchema,
} from "../../../../packages/core/src/schema";

// ID — permissive (matches eventSchema.ts EventFrameSchema.nodeId)
const IdString = z.string().min(1);

// v0.7 Phase 4 — caller-supplied createNode id: a UUID or a slug. One regex
// covers both (UUIDs are hex + hyphens, 36 chars ≤ 64). Collision against the
// live tree is rejected renderer-side with duplicate_id.
const CallerNodeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);

// v0.7 CONC-01: optimistic-concurrency guard accepted by every write tool.
// Must be declared here or z.object() strips it before the renderer's
// stale_write gate ever sees it. Optional — omitted keeps pre-v0.7
// last-writer-wins behavior.
const ExpectedRevision = z.number().int().min(1).optional();

// st-mcp: a status input is any non-empty string here. This process does not
// hold the open roadmap; the renderer resolves the id (or a category name)
// against its statusConfig and answers invalid_status with the valid ids.
const StatusInput = z.string().min(1);

// v0.9.3: shallow patch of a node's branch / pull request link. A null value
// deletes that key; `git: null` removes the link. Formats are checked
// renderer-side against GitLinkSchema (invalid_git with field and value);
// `auto` is refused here because GitHub sync writes it, not agents.
const GitLinkPatchInput = z
	.strictObject({
		repo: z.string().nullable().optional(),
		branch: z.string().nullable().optional(),
		pr: z.number().nullable().optional(),
		head: z.string().nullable().optional(),
	})
	.nullable();

// -- Read tools --------------------------------------------------------------

const GetNodeInputSchema = z.object({
	nodeId: IdString,
});

const FindNodesInputSchema = z.object({
	titleContains: z.string().optional(),
	status: z.string().optional(),
	category: StatusCategorySchema.optional(),
	type: z.string().optional(),
	metaKey: z.string().optional(),
	metaValue: z.unknown().optional(),
	parentId: IdString.optional(),
	branch: z.string().optional(),
	hasPr: z.boolean().optional(),
});

// -- Create tools ------------------------------------------------------------

const CreateNodeInputSchema = z.object({
	parentId: IdString,
	title: z.string().min(1).max(200),
	id: CallerNodeId.optional(),
	type: z.string().optional(),
	status: StatusInput.optional(),
	notes: z.string().optional(),
	metadata: z.record(z.string(), z.unknown()).optional(),
	git: GitLinkPatchInput.optional(),
	check: NewNodeCheckSchema.optional(),
	expectedRevision: ExpectedRevision,
});

const CreateRoadmapInputSchema = z.object({
	title: z.string().min(1).optional(),
	statusConfig: NewStatusConfigSchema.optional(),
	typeConfig: z.array(TypeConfigSchema).optional(),
});

// -- Update tools ------------------------------------------------------------

const RenameNodeInputSchema = z.object({
	nodeId: IdString,
	title: z.string().min(1).max(200),
	expectedRevision: ExpectedRevision,
});

const UpdateNodeStatusInputSchema = z.object({
	nodeId: IdString,
	status: StatusInput,
	meta: z.record(z.string(), z.unknown()).optional(),
	expectedRevision: ExpectedRevision,
});

const UpdateNodeTypeInputSchema = z.object({
	nodeId: IdString,
	type: z.string(),
	expectedRevision: ExpectedRevision,
});

const UpdateNodeNotesInputSchema = z.object({
	nodeId: IdString,
	notes: z.string(),
	// v0.7 Phase 4 — "append" joins existing notes + "\n\n" + notes; omitted
	// or "replace" keeps the pre-v0.7 overwrite behavior.
	mode: z.enum(["replace", "append"]).optional(),
	expectedRevision: ExpectedRevision,
});

// D-04 PATCH semantics: null deletes the key. patch is REQUIRED (empty object
// is allowed and is a no-op). Without z.record(...) here the renderer's
// `Object.entries(args.patch)` would crash on patch=null and silently no-op
// on patch=42 — the bugs WR-01 specifically calls out.
const UpdateNodeMetadataInputSchema = z.object({
	nodeId: IdString,
	patch: z.record(z.string(), z.unknown().nullable()),
	expectedRevision: ExpectedRevision,
});

// v0.7 Phase 2 — atomic batch write. 1..100 items; each item must carry at
// least one of status/notes/metadata/git (enforced via .refine → invalid_input).
// metadata uses the same D-04 PATCH semantics as updateNodeMetadata (null
// deletes the key). Node existence and the status are checked renderer-side,
// against the open roadmap.
const UpdateNodesInputSchema = z.object({
	updates: z
		.array(
			z
				.object({
					nodeId: IdString,
					status: StatusInput.optional(),
					notes: z.string().optional(),
					// v0.9.3: how `notes` lands, as updateNodeNotes' `mode`.
					notesMode: z.enum(["replace", "append"]).optional(),
					metadata: z.record(z.string(), z.unknown().nullable()).optional(),
					git: GitLinkPatchInput.optional(),
					check: NewNodeCheckSchema.optional(),
				})
				.refine(
					(u) =>
						u.status !== undefined ||
						u.notes !== undefined ||
						u.metadata !== undefined ||
						u.git !== undefined ||
						u.check !== undefined,
					{
						message:
							"Each update needs at least one of status, notes, metadata, git, check",
					},
				),
		)
		.min(1)
		.max(100),
	expectedRevision: ExpectedRevision,
});

const MoveNodeInputSchema = z.object({
	nodeId: IdString,
	newParentId: IdString,
	position: z.number().int().min(0).optional(),
	expectedRevision: ExpectedRevision,
});

// Runs a node's check (docs/node-proof.md).
const CheckNodeInputSchema = z.object({
	nodeId: IdString,
	again: z.boolean().optional(),
	correction: CorrectionReasonSchema.optional(),
});

// -- Delete tool -------------------------------------------------------------

const DeleteNodeInputSchema = z.object({
	nodeId: IdString,
	cascade: z.boolean().optional(),
	expectedRevision: ExpectedRevision,
});

// -- File-lifecycle tools ----------------------------------------------------

const SaveFileInputSchema = z.object({}).passthrough(); // no required args

const SaveFileAsInputSchema = z.object({
	path: z.string().min(1),
});

const OpenFileInputSchema = z.object({
	path: z.string().min(1),
});

// -- Schemas with no input (read tools that take no args) --------------------

const NoArgsSchema = z.object({}).passthrough();

// -- Tool registry -----------------------------------------------------------

// Map of method name → input schema. Tools missing from this map are forwarded
// to the renderer untouched (which then returns unknown_tool for unknown
// methods, or accepts no-arg calls). This conservative default keeps forward
// compatibility for tools added between plugin and desktop releases.
const TOOL_SCHEMAS: Record<string, z.ZodType> = {
	// Read
	getRoadmap: NoArgsSchema,
	getNode: GetNodeInputSchema,
	findNodes: FindNodesInputSchema,
	getStatusConfig: NoArgsSchema,
	getTypeConfig: NoArgsSchema,
	getOpenFile: NoArgsSchema,
	// Create
	createNode: CreateNodeInputSchema,
	createRoadmap: CreateRoadmapInputSchema,
	// Update
	renameNode: RenameNodeInputSchema,
	updateNodeStatus: UpdateNodeStatusInputSchema,
	updateNodeType: UpdateNodeTypeInputSchema,
	updateNodeNotes: UpdateNodeNotesInputSchema,
	updateNodeMetadata: UpdateNodeMetadataInputSchema,
	updateNodes: UpdateNodesInputSchema,
	moveNode: MoveNodeInputSchema,
	checkNode: CheckNodeInputSchema,
	// Delete
	deleteNode: DeleteNodeInputSchema,
	// File-lifecycle
	saveFile: SaveFileInputSchema,
	saveFileAs: SaveFileAsInputSchema,
	openFile: OpenFileInputSchema,
	// Viewport
	cameraFitView: NoArgsSchema,
	revealNode: GetNodeInputSchema,
};

export type ValidationResult =
	| { ok: true; data: Record<string, unknown> }
	| { ok: false; code: "invalid_input"; error: string; hint: string };

/**
 * Validate `params` against the schema registered for `method`. Methods not in
 * the registry are passed through unchanged (forward compatibility — see
 * comment above TOOL_SCHEMAS). On failure, returns a structured error using
 * the same shape the rest of agentRequestHandler emits.
 */
export function validateToolInput(
	method: string,
	params: Record<string, unknown>,
): ValidationResult {
	const schema = Object.hasOwn(TOOL_SCHEMAS, method)
		? TOOL_SCHEMAS[method]
		: undefined;
	if (!schema) {
		// Unknown method — let the renderer handle it (returns unknown_tool).
		return { ok: true, data: params };
	}
	const parsed = schema.safeParse(params);
	if (parsed.success) {
		return { ok: true, data: parsed.data as Record<string, unknown> };
	}
	const issue = parsed.error.issues[0];
	const path = issue.path.map(String).join(".");
	return {
		ok: false,
		code: "invalid_input",
		error: `Invalid input for ${method}: ${path ? `${path}: ` : ""}${issue.message}`,
		hint: "Check the tool's input schema and resend.",
	};
}
