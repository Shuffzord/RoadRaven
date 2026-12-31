// Phase 6 Plan 06-04 — renderer dispatcher (the brain of Phase 6).
//
// Single switch on tool name routing every agent tool call to a roadmapStore
// action and writing a synthetic IntegrationEvent into the audit drawer (D-09)
// for every mutating tool. Cross-ref-boundary, kill-switch, path-allowlist
// gates run upstream in Bun (Plan 06-03).
//
// Renderer-side gates: no_file_loaded (D-06), node_not_found,
// cascade_required (D-11), cannot_delete_last_root, move_would_create_cycle,
// unknown_tool.
import { z } from "zod";
import type { NodeCheck } from "../../../../../packages/core/src/check";
import {
	applyGitPatch,
	type GitLinkPatch,
	readGitLink,
} from "../../../../../packages/core/src/gitLink";
import { LIFECYCLE_NODE_ID } from "../../../../../packages/core/src/plugin";
import type {
	GitLink,
	RoadmapNode,
	RoadmapSchema,
	StatusConfig,
} from "../../../../../packages/core/src/schema";
import {
	NEW_STATUS_CONFIG_HINT,
	NewStatusConfigSchema,
	StatusCategorySchema,
	TypeConfigSchema,
} from "../../../../../packages/core/src/schema";
import {
	categoryOf,
	defaultStatusFor,
	isDeclaredStatus,
	statusListOf,
	unknownStatusHint,
} from "../../../../../packages/core/src/statusCategory";
import type { IntegrationEvent } from "../../../../../shared/types";
import { serializeFileOperation } from "../fileOperationQueue";
import { isDescendantOf } from "../lib/treeWalk";
import { withoutHistory } from "../store/historyStore";
import { checkNodeTool, gateAgentWrite } from "./agentProofGate";

export type AgentResult =
	| { ok: true; data: unknown }
	| { ok: false; error: string; code: string; hint?: string; data?: unknown };

type LogStoreState = ReturnType<
	typeof import("../store/eventLogStore").useEventLogStore.getState
>;
type RoadmapStoreState = ReturnType<
	typeof import("../store/roadmapStore").useRoadmapStore.getState
>;

/**
 * v0.8.4 Phase 6 (D-15): what an agent does is not the user's edit. Every
 * store mutation this dispatcher makes goes through `quiet`, which suspends
 * undo recording for exactly that call — so an agent mutation never enters
 * the undo history and never clears its redo stack, wherever the `await`s in
 * the dispatch happen to sit.
 */
function quiet<T>(fn: () => T): T {
	return withoutHistory(fn);
}

// WR-05 (06-REVIEW): cap drawer-audit `meta.args` to 2KB. Without this, an
// agent (or malicious WS client) can pin ~1000 megabytes of metadata in the
// renderer by spamming `updateNodeNotes` with large payloads — the
// EVENT_LOG_ROW_CAP is 1000, but each row was unbounded in size.
//
// We mirror the eventSchema.ts META_MAX_BYTES (8KB) but use a tighter 2KB
// cap because (a) the drawer is a UI surface, not a transport buffer, and
// (b) tool args are typically much smaller than the runtime metadata events
// carry — 2KB covers create/update args comfortably and forces large notes
// payloads to be summarised.
const DRAWER_ARGS_MAX_BYTES = 2 * 1024;

function sanitizeArgsForAudit(
	args: Record<string, unknown>,
): Record<string, unknown> {
	let json: string;
	try {
		json = JSON.stringify(args);
	} catch {
		return { _truncated: true, reason: "non-serializable args" };
	}
	const byteLen = new TextEncoder().encode(json).byteLength;
	if (byteLen <= DRAWER_ARGS_MAX_BYTES) return args;
	// Pass 1: per-field replace large string values with a stub. This keeps
	// the structure (and metadata keys) intact for filter/search.
	const truncated: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(args)) {
		if (typeof v === "string" && v.length > 256) {
			truncated[k] = `[truncated ${v.length} chars]`;
		} else if (
			v !== null &&
			typeof v === "object" &&
			new TextEncoder().encode(JSON.stringify(v)).byteLength > 512
		) {
			truncated[k] = "[truncated object]";
		} else {
			truncated[k] = v;
		}
	}
	truncated._truncated = true;
	truncated._originalBytes = byteLen;
	// Pass 2: if still too big, drop everything and keep just the marker.
	const finalBytes = new TextEncoder().encode(
		JSON.stringify(truncated),
	).byteLength;
	if (finalBytes > DRAWER_ARGS_MAX_BYTES) {
		return {
			_truncated: true,
			_originalBytes: byteLen,
			_reason: "args exceeded 2KB after per-field stubbing",
		};
	}
	return truncated;
}

/**
 * Mark a node as recently touched by an agent so the in-canvas live pulse +
 * plugin glyph fire for ANY agent-driven mutation, not just updateNodeStatus.
 * Source defaults to "claude-code" (this plugin's identity) but is overridden
 * by `args.meta.source` when the caller specifies it (e.g., the storytelling
 * runner sets "github-actions" on Tier-2-style mutations).
 */
function recordAgentLive(
	nodeId: string,
	args: Record<string, unknown>,
	store: RoadmapStoreState,
): void {
	const meta = (args.meta ?? {}) as Record<string, unknown>;
	const source = typeof meta.source === "string" ? meta.source : "claude-code";
	quiet(() => store.recordLiveSource(nodeId, source, meta));
}

function appendAgentDrawerEvent(
	tool: string,
	nodeId: string,
	args: Record<string, unknown>,
	store: RoadmapStoreState,
	eventLogStore: LogStoreState,
): void {
	const node =
		nodeId === LIFECYCLE_NODE_ID ? null : store.nodeIndex.get(nodeId);
	const event: IntegrationEvent = {
		nodeId,
		status: node?.status ?? "unknown",
		source: "claude-code",
		timestamp: new Date().toISOString(),
		meta: {
			tool,
			args: sanitizeArgsForAudit(args),
			label: `Claude → ${tool}`,
		},
	};
	eventLogStore.appendEvents([event]);
}

interface FindNodesFilter {
	titleContains?: string;
	status?: string;
	category?: string;
	type?: string;
	metaKey?: string;
	metaValue?: unknown;
	parentId?: string;
	// v0.9.3: on the link as readGitLink gives it, legacy metadata included.
	branch?: string;
	hasPr?: boolean;
}

function matchesGitFilter(node: RoadmapNode, filter: FindNodesFilter): boolean {
	if (filter.branch === undefined && filter.hasPr === undefined) return true;
	const link = readGitLink(node);
	if (filter.branch !== undefined && link?.branch !== filter.branch)
		return false;
	return (
		filter.hasPr === undefined || (link?.pr !== undefined) === filter.hasPr
	);
}

/** v0.9.3: a node as getNode / findNodes answer it, with `git` as readGitLink
 *  gives it, so a roadmap with only legacy keys answers like a migrated one. */
function withGitLink(node: RoadmapNode): RoadmapNode {
	const git = readGitLink(node);
	return git ? { ...node, git } : node;
}

function matchesFilter(
	node: RoadmapNode,
	parentId: string | null,
	filter: FindNodesFilter,
): boolean {
	if (filter.titleContains !== undefined) {
		if (!node.title.toLowerCase().includes(filter.titleContains.toLowerCase()))
			return false;
	}
	if (filter.status !== undefined && node.status !== filter.status)
		return false;
	if (filter.type !== undefined && node.type !== filter.type) return false;
	if (filter.parentId !== undefined && parentId !== filter.parentId)
		return false;
	if (!matchesGitFilter(node, filter)) return false;
	if (filter.metaKey !== undefined) {
		const v = node.metadata?.[filter.metaKey];
		if (filter.metaValue !== undefined && v !== filter.metaValue) return false;
		if (filter.metaValue === undefined && v === undefined) return false;
	}
	return true;
}

type StatusSource = Pick<RoadmapSchema, "statusConfig">;

/**
 * st-mcp: the status an agent's input means in this roadmap. A declared id is
 * itself (it wins over a category name of the same spelling); a category name
 * means the roadmap's default status of that category. Undefined when the
 * roadmap has no such status. The Event API allowlist (rpc.ts) takes the same
 * statusListOf ids.
 */
function resolveStatus(schema: StatusSource, input: string) {
	if (isDeclaredStatus(schema, input)) return input;
	const category = StatusCategorySchema.safeParse(input);
	if (!category.success) return undefined;
	const status = defaultStatusFor(schema, category.data);
	return isDeclaredStatus(schema, status) ? status : undefined;
}

function statusHint(schema: StatusSource): string {
	const ids = statusListOf(schema).map((e) => e.id);
	return unknownStatusHint(ids.join(", "), schema);
}

function invalidStatus(schema: StatusSource, input: unknown): AgentResult {
	return {
		ok: false,
		error: `Status '${String(input)}' is not a status of this roadmap.`,
		code: "invalid_status",
		hint: statusHint(schema),
	};
}

type RoadmapUpdates = {
	title?: string;
	statusConfig?: StatusConfig[];
	typeConfig?: z.infer<typeof TypeConfigSchema>[];
};

/**
 * createRoadmap's overrides on the new roadmap. A status list of its own moves
 * the root to that list's default open status, so the root holds a status the
 * roadmap declares. The root is edited in place, as the store edits nodes, so
 * the node index stays right.
 */
function withRoadmapUpdates(
	schema: RoadmapSchema,
	updates: RoadmapUpdates,
): RoadmapSchema {
	const { statusConfig } = updates;
	if (statusConfig) {
		const status = defaultStatusFor({ statusConfig }, "open");
		for (const root of schema.nodes) root.status = status;
	}
	return { ...schema, ...updates };
}

function walkNodes(
	nodes: RoadmapNode[],
	parentId: string | null,
	visit: (n: RoadmapNode, parentId: string | null) => void,
): void {
	for (const n of nodes) {
		visit(n, parentId);
		if (n.children) walkNodes(n.children, n.id, visit);
	}
}

/**
 * D-07 live overlay helper. Phase 4's applyEventBatch (roadmapStore.ts ~840) ALREADY
 * mutates `node.status` in place when an event lands, so the in-memory tree carries
 * the merged value. This helper re-asserts the invariant and is the single place we
 * document "merged status wins within the 30s window" for read tools.
 *
 * Returns the node unchanged when:
 *   - liveEventMeta has no entry for this nodeId, OR
 *   - the entry's lastEventAt is older than 30 seconds (live window expired).
 *
 * Returns the node as-is otherwise (the in-place applyEventBatch mutation already
 * applied the overlay; nothing more to do — but downstream code can rely on the
 * fact that THIS function ran and the value is correct per D-07).
 */
function mergeLiveStatus(
	node: RoadmapNode,
	liveEventMeta: Record<
		string,
		{ lastEventAt: number; source?: string; meta?: Record<string, unknown> }
	>,
): RoadmapNode {
	const live = liveEventMeta[node.id];
	const LIVE_WINDOW_MS = 30_000;
	if (!live || Date.now() - live.lastEventAt > LIVE_WINDOW_MS) return node;
	// Phase 4 already mutated node.status in place; return node unchanged.
	// (The function exists to make the D-07 contract explicit at the read tool boundary.)
	return node;
}

function walkAndMerge(
	root: RoadmapNode,
	liveEventMeta: Record<
		string,
		{ lastEventAt: number; source?: string; meta?: Record<string, unknown> }
	>,
): RoadmapNode {
	const merged = mergeLiveStatus(root, liveEventMeta);
	if (!merged.children?.length) return merged;
	return {
		...merged,
		children: merged.children.map((c) => walkAndMerge(c, liveEventMeta)),
	};
}

function buildAncestorIds(
	schema: { nodes: RoadmapNode[] },
	targetId: string,
): { parentId: string | null; ancestorIds: string[] } {
	const path: string[] = [];
	function dfs(arr: RoadmapNode[], trail: string[]): boolean {
		for (const n of arr) {
			if (n.id === targetId) {
				path.push(...trail);
				return true;
			}
			if (n.children && dfs(n.children, [...trail, n.id])) return true;
		}
		return false;
	}
	dfs(schema.nodes, []);
	return {
		parentId: path.length > 0 ? path[path.length - 1] : null,
		ancestorIds: path,
	};
}

// The tools the dispatcher below has a case for; getOpenFile reports them.
const SUPPORTED_TOOLS = [
	"getRoadmap",
	"getNode",
	"findNodes",
	"getStatusConfig",
	"getTypeConfig",
	"getOpenFile",
	"createNode",
	"createRoadmap",
	"renameNode",
	"updateNodeStatus",
	"updateNodeType",
	"updateNodeNotes",
	"updateNodeMetadata",
	"updateNodes",
	"moveNode",
	"checkNode",
	"deleteNode",
	"saveFile",
	"saveFileAs",
	"openFile",
	"cameraFitView",
	"revealNode",
];

/**
 * v0.7 Phase 4: mode "append" joins existing notes + blank line + new text;
 * empty/absent existing notes fall through to a plain set.
 */
function nextNotes(
	existing: string | undefined,
	notes: string,
	mode: unknown,
): string {
	return mode === "append" && existing ? `${existing}\n\n${notes}` : notes;
}

type BatchUpdateItem = {
	nodeId: string;
	status?: string;
	notes?: string;
	notesMode?: "replace" | "append";
	metadata?: Record<string, unknown | null>;
	git?: GitLinkPatch | null;
	check?: NodeCheck;
};

type StagedNode = Pick<RoadmapNode, "notes" | "metadata" | "git">;
type ResolvedItem = {
	nodeId: string;
	status?: string;
	notes?: string;
	metadata?: Record<string, unknown>;
	git?: GitLink | null;
	check?: NodeCheck;
};

/**
 * One batch item against what earlier items left its node at. v0.9.3: `git`
 * lands after the item's metadata patch (applyGitPatch), and its final
 * metadata is the one without the legacy link keys.
 */
function resolveBatchItem(
	u: BatchUpdateItem,
	current: StagedNode,
): ResolvedItem | { ok: false; field: string; value: unknown } {
	const notes =
		u.notes === undefined
			? undefined
			: nextNotes(current.notes, u.notes, u.notesMode);
	const metadata =
		u.metadata === undefined
			? undefined
			: mergeMetadataPatch(current.metadata, u.metadata);
	const { nodeId, status, check } = u;
	const item = { nodeId, status, notes, metadata, check };
	if (u.git === undefined) return item;
	const link = applyGitPatch(
		{ git: current.git, metadata: metadata ?? current.metadata },
		u.git,
	);
	if (!link.ok) return link;
	return { ...item, metadata: link.metadata, git: link.git ?? null };
}

function stageItem(current: StagedNode, item: ResolvedItem): StagedNode {
	return {
		notes: item.notes ?? current.notes,
		metadata: item.metadata ?? current.metadata,
		git: item.git === undefined ? current.git : (item.git ?? undefined),
	};
}

/**
 * v0.7 Phase 2 — atomic batch write (`updateNodes`). Validates EVERY item
 * first (all-or-nothing: any failure rejects the whole batch with a per-item
 * `{index, nodeId, code, field, value}` report and NOTHING is applied), then
 * applies via ONE store action so revision and statusTick each bump at most once
 * per batch. Items on one node compose in order.
 */
function handleUpdateNodesBatch(
	args: Record<string, unknown>,
	store: RoadmapStoreState,
	roadmapStore: typeof import("../store/roadmapStore").useRoadmapStore,
	eventLog: LogStoreState,
): AgentResult {
	const updates = args.updates as BatchUpdateItem[];
	const schema = { statusConfig: store.schema?.statusConfig };
	const failures: Array<{
		index: number;
		nodeId: string;
		code: string;
		field: string;
		value: unknown;
	}> = [];
	// What earlier items in the batch leave a node's notes, metadata and git at.
	const staged = new Map<string, StagedNode>();
	const resolved: ResolvedItem[] = [];
	updates.forEach((u, index) => {
		const node = store.nodeIndex.get(u.nodeId);
		if (!node) {
			failures.push({
				index,
				nodeId: u.nodeId,
				code: "node_not_found",
				field: "nodeId",
				value: u.nodeId,
			});
			return;
		}
		const status =
			u.status === undefined ? undefined : resolveStatus(schema, u.status);
		if (u.status !== undefined && status === undefined) {
			failures.push({
				index,
				nodeId: u.nodeId,
				code: "invalid_status",
				field: "status",
				value: u.status,
			});
		}
		const current = staged.get(u.nodeId) ?? node;
		const item = resolveBatchItem({ ...u, status }, current);
		if ("ok" in item) {
			const { field, value } = item;
			failures.push({
				index,
				nodeId: u.nodeId,
				code: "invalid_git",
				field,
				value,
			});
			return;
		}
		staged.set(u.nodeId, stageItem(current, item));
		resolved.push(item);
	});
	if (failures.length > 0) {
		return {
			ok: false,
			error: `Batch rejected: ${failures.length} of ${updates.length} item(s) failed validation. Nothing was applied.`,
			code: "batch_validation_failed",
			hint: failures.some((f) => f.code === "invalid_status")
				? `Fix the listed items and resend the whole batch. ${statusHint(schema)}`
				: "Fix the listed items and resend the whole batch.",
			data: { failures },
		};
	}
	const changed = quiet(() => store.updateNodesBatch(resolved));
	// Live pulse for every touched node in ONE setState — recordAgentLive/
	// recordLiveSource bumps statusTick per call, which would break the
	// "statusTick bumps once per batch" contract (updateNodesBatch already
	// bumped it, so the pulse re-render is covered).
	const lastEventAt = Date.now();
	roadmapStore.setState((s) => {
		const nextLive = { ...s.liveEventMeta };
		for (const u of updates) {
			nextLive[u.nodeId] = { lastEventAt, source: "claude-code" };
		}
		return { liveEventMeta: nextLive };
	});
	// Per-item drawer audit (D-09) — same surfacing as the single
	// updateNodeStatus path, one event per batch item.
	for (const u of updates) {
		appendAgentDrawerEvent(
			"updateNodes",
			u.nodeId,
			u as unknown as Record<string, unknown>,
			store,
			eventLog,
		);
	}
	return {
		ok: true,
		data: {
			updated: updates.length,
			// Final revision AFTER the single batch bump — agents chain the next
			// expectedRevision from here without a re-read.
			revision: roadmapStore.getState().agentRevision,
			results: resolved.map(({ nodeId }, i) => ({
				nodeId,
				changed: changed[i].length > 0 ? changed[i] : "unchanged",
			})),
		},
	};
}

const GIT_HINT =
	"repo is owner/name, branch has no spaces, pr is a positive integer, head is a 7-40 character hex commit.";

/**
 * v0.9.3: createNode's metadata and link after its `git` patch, through the
 * same applyGitPatch as updateNodes — or the invalid_git answer.
 */
function createNodeFields(
	args: Record<string, unknown>,
): { metadata?: Record<string, unknown>; git?: GitLink } | AgentResult {
	const metadata =
		args.metadata && typeof args.metadata === "object"
			? (args.metadata as Record<string, unknown>)
			: undefined;
	if (args.git === undefined) return { metadata };
	const link = applyGitPatch({ metadata }, args.git as GitLinkPatch | null);
	if (link.ok) return { metadata: link.metadata, git: link.git };
	return {
		ok: false,
		error: `Invalid ${link.field}: ${JSON.stringify(link.value)}.`,
		code: "invalid_git",
		hint: GIT_HINT,
		data: { field: link.field, value: link.value },
	};
}

/** D-04 shallow PATCH merge: null value deletes that key, unlisted preserved. */
function mergeMetadataPatch(
	current: Record<string, unknown> | undefined,
	patch: Record<string, unknown | null>,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...(current ?? {}) };
	for (const [k, v] of Object.entries(patch)) {
		if (v === null) delete next[k];
		else next[k] = v;
	}
	return next;
}

/**
 * Phase 6 PLUG-AGENT-* — renderer dispatcher.
 *
 * Gates: no_file_loaded (except createRoadmap, getOpenFile, openFile),
 *        node_not_found, cascade_required, cannot_delete_last_root,
 *        move_would_create_cycle, unknown_tool.
 *
 * Cross-ref-boundary, kill-switch, path-allowlist live in Bun (Plan 06-03).
 *
 * Drawer audit (D-09) emits IntegrationEvent for every mutating tool.
 *
 * Store mutations go through `quiet` (v0.8.4 Phase 6, D-15): agent edits are
 * not undoable.
 */
export async function handleAgentRequest(
	tool: string,
	args: Record<string, unknown>,
	judged = false,
): Promise<AgentResult> {
	if (!judged)
		return gateAgentWrite(tool, args, resolveStatus, (checked) =>
			handleAgentRequest(tool, checked, true),
		);
	const { useRoadmapStore, hasUnsavedEdits } = await import(
		"../store/roadmapStore"
	);
	const { useEventLogStore } = await import("../store/eventLogStore");
	const store = useRoadmapStore.getState();
	const eventLog = useEventLogStore.getState();
	const schema = store.schema;
	// st-mcp: the open roadmap's statuses, for the status inputs and reads.
	const statuses = { statusConfig: schema?.statusConfig };

	// Tools that don't require a loaded schema. openFile MUST be here (v0.7
	// Phase 4 dogfood fix): with no schema loaded, no_file_loaded's hint says
	// "call openFile(path)" — gating openFile itself behind the schema made
	// that recovery path a deadlock.
	const SCHEMA_OPTIONAL = new Set(["createRoadmap", "getOpenFile", "openFile"]);
	if (!schema && !SCHEMA_OPTIONAL.has(tool)) {
		return {
			ok: false,
			error: "No roadmap file is loaded.",
			code: "no_file_loaded",
			hint: "Open a roadmap or call openFile(path).",
		};
	}

	// v0.7 CONC-01: optimistic concurrency. Write tools may carry
	// expectedRevision (captured from a prior getRoadmap/getNode); a mismatch
	// means the tree changed since that read, so fail loudly instead of writing
	// on a stale picture. Omitted expectedRevision keeps pre-v0.7 behavior.
	// Enforced here (not Bun-side) because the renderer owns the live schema —
	// same reason no_file_loaded / node_not_found live here.
	const WRITE_TOOLS = new Set([
		"createNode",
		"deleteNode",
		"moveNode",
		"renameNode",
		"updateNodeStatus",
		"updateNodeType",
		"updateNodeMetadata",
		"updateNodeNotes",
		"updateNodes",
	]);
	if (WRITE_TOOLS.has(tool) && typeof args.expectedRevision === "number") {
		const currentRevision = store.agentRevision;
		if (args.expectedRevision !== currentRevision) {
			return {
				ok: false,
				error: "Roadmap changed since your last read.",
				code: "stale_write",
				hint: "Call getRoadmap for the current revision and replay your change.",
				data: { currentRevision },
			};
		}
	}

	// D-07 live overlay snapshot — reused by getRoadmap, getNode, findNodes.
	const liveEventMeta = store.liveEventMeta;

	switch (tool) {
		// -------- READ TOOLS (D-01, D-07 live-overlay merge) --------
		case "getRoadmap": {
			// D-07: walk the tree and apply live overlay (overlay wins within 30s window).
			//
			// WR-09 (06-REVIEW): mergeLiveStatus is a no-op (Phase 4's
			// applyEventBatch already mutated node.status in place). When no
			// live overlay entries exist we can skip the full top-down clone
			// entirely and return schema.nodes directly. The clone runs only
			// when liveEventMeta has at least one entry — same correctness as
			// before, materially less garbage on every getRoadmap call.
			//
			// biome-ignore lint/style/noNonNullAssertion: schema null-checked above
			const safeSchema = schema!;
			const hasLiveOverlay = Object.keys(liveEventMeta).length > 0;
			const mergedNodes = hasLiveOverlay
				? safeSchema.nodes.map((n) => walkAndMerge(n, liveEventMeta))
				: safeSchema.nodes;
			const mergedSchema = { ...safeSchema, nodes: mergedNodes };
			return {
				ok: true,
				data: {
					schema: mergedSchema,
					filePath: store.filePath,
					isUntitled: store.isUntitled,
					// v0.7 CONC-01: top-level echo so agents can pass it back as
					// expectedRevision without digging into schema.
					revision: store.agentRevision,
				},
			};
		}

		case "getNode": {
			const nodeId = args.nodeId as string;
			const node = store.nodeIndex.get(nodeId);
			if (!node) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
					hint: "Call getRoadmap or findNodes to discover node IDs.",
				};
			}
			// D-07: return the merged node (overlay wins within 30s window).
			const merged = mergeLiveStatus(node, liveEventMeta);
			// biome-ignore lint/style/noNonNullAssertion: schema null-checked above
			const ancestry = buildAncestorIds(schema!, nodeId);
			return {
				ok: true,
				data: {
					node: withGitLink(merged),
					parentId: ancestry.parentId,
					ancestorIds: ancestry.ancestorIds,
					// v0.7 CONC-01: see getRoadmap above.
					revision: store.agentRevision,
				},
			};
		}

		case "findNodes": {
			const filter = args as FindNodesFilter;
			const out: Array<{ node: RoadmapNode; parentId: string | null }> = [];
			// D-07: filter operates on merged statuses (Phase 4 already mutated node.status in place;
			// mergeLiveStatus is a no-op on the actual data but documents the contract).
			// biome-ignore lint/style/noNonNullAssertion: schema null-checked above
			walkNodes(schema!.nodes, null, (n, parentId) => {
				const mergedNode = mergeLiveStatus(n, liveEventMeta);
				const inCategory =
					filter.category === undefined ||
					categoryOf(statuses, mergedNode.status) === filter.category;
				if (inCategory && matchesFilter(mergedNode, parentId, filter))
					out.push({ node: withGitLink(mergedNode), parentId });
			});
			return { ok: true, data: { nodes: out } };
		}

		case "getStatusConfig":
			return { ok: true, data: { statusConfig: statusListOf(statuses) } };

		case "getTypeConfig":
			// biome-ignore lint/style/noNonNullAssertion: schema null-checked above
			return { ok: true, data: { typeConfig: schema!.typeConfig ?? [] } };

		case "getOpenFile": {
			const { APP_VERSION } = await import("../lib/appVersion");
			return {
				ok: true,
				data: {
					filePath: store.filePath,
					isUntitled: store.isUntitled,
					title: schema?.title ?? null,
					nodeCount: store.nodeIndex.size,
					// v0.9.3: the plugin reads a missing appVersion as "app older than 0.9.3".
					appVersion: APP_VERSION,
					supportedTools: SUPPORTED_TOOLS,
				},
			};
		}

		// -------- CREATE TOOLS --------
		case "createNode": {
			const parentId = args.parentId as string;
			const title = args.title as string;
			const status =
				args.status === undefined
					? undefined
					: resolveStatus(statuses, String(args.status));
			if (args.status !== undefined && !status)
				return invalidStatus(statuses, args.status);
			// v0.7 Phase 4: optional caller-supplied id (format validated by the
			// Bun gate). Keeps node identity stable across delete/recreate.
			const requestedId = typeof args.id === "string" ? args.id : undefined;
			if (requestedId !== undefined && store.nodeIndex.has(requestedId)) {
				return {
					ok: false,
					error: `A node with id '${requestedId}' already exists.`,
					code: "duplicate_id",
					hint: "Pick a different id, or omit id to auto-generate one.",
				};
			}
			const fields = createNodeFields(args);
			if ("ok" in fields) return fields;
			const meta = (args.meta ?? {}) as Record<string, unknown>;
			const source =
				typeof meta.source === "string" ? meta.source : "claude-code";
			const newId = quiet(() =>
				store.addChild(parentId, title, requestedId, {
					status,
					type: typeof args.type === "string" ? args.type : undefined,
					notes: typeof args.notes === "string" ? args.notes : undefined,
					...fields,
					check: args.check as NodeCheck | undefined,
					liveEvent: { lastEventAt: Date.now(), source, meta },
				}),
			);
			if (!newId) {
				return {
					ok: false,
					error: `Parent node '${parentId}' not found.`,
					code: "node_not_found",
				};
			}
			const post = useRoadmapStore.getState();
			appendAgentDrawerEvent("createNode", newId, args, post, eventLog);
			return { ok: true, data: { nodeId: newId } };
		}

		case "createRoadmap": {
			// Optional title/configs override after creation.
			//
			// WR-03 (06-REVIEW): apply overrides via useRoadmapStore.setState
			// (immutable spread) instead of mutating post.schema directly.
			// The previous form mutated the same object reference Zustand
			// holds, so subscribers were not notified — drawer audit + any UI
			// bound to schema.title would not re-render until something else
			// triggered a state update.
			//
			// Also Zod-validates statusConfig / typeConfig before accepting
			// them — the prior `as typeof ...` cast let malformed configs
			// (missing required `id`/`label`) through, breaking subsequent
			// operations that assume well-formed entries.
			const updates: RoadmapUpdates = {};
			if (typeof args.title === "string") updates.title = args.title;
			if (Array.isArray(args.statusConfig)) {
				const parsed = NewStatusConfigSchema.safeParse(args.statusConfig);
				if (!parsed.success) {
					return {
						ok: false,
						error: `Invalid statusConfig: ${parsed.error.issues[0].message}`,
						code: "invalid_input",
						hint: NEW_STATUS_CONFIG_HINT,
					};
				}
				updates.statusConfig = parsed.data;
			}
			if (Array.isArray(args.typeConfig)) {
				const parsed = z.array(TypeConfigSchema).safeParse(args.typeConfig);
				if (!parsed.success) {
					return {
						ok: false,
						error: `Invalid typeConfig: ${parsed.error.issues[0].message}`,
						code: "invalid_input",
						hint: "Each entry must have id and label.",
					};
				}
				updates.typeConfig = parsed.data;
			}
			return serializeFileOperation<AgentResult>(async () => {
				if (typeof window !== "undefined") {
					const { electroview } = await import("../rpc");
					if (electroview?.rpc) {
						await electroview.rpc.request.newFile({});
					}
				}
				useRoadmapStore.getState().newUntitledSchema();
				if (Object.keys(updates).length > 0) {
					useRoadmapStore.setState((s) => ({
						schema: s.schema ? withRoadmapUpdates(s.schema, updates) : s.schema,
					}));
				}
				const post = useRoadmapStore.getState();
				appendAgentDrawerEvent(
					"createRoadmap",
					LIFECYCLE_NODE_ID,
					args,
					post,
					eventLog,
				);
				return {
					ok: true,
					data: { schema: post.schema, isUntitled: true },
				};
			});
		}

		// -------- UPDATE TOOLS --------
		case "renameNode": {
			const nodeId = args.nodeId as string;
			if (!store.nodeIndex.get(nodeId)) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
				};
			}
			quiet(() => store.renameNode(nodeId, args.title as string));
			recordAgentLive(nodeId, args, store);
			appendAgentDrawerEvent("renameNode", nodeId, args, store, eventLog);
			return { ok: true, data: { ok: true } };
		}

		case "updateNodeStatus": {
			const nodeId = args.nodeId as string;
			const status = resolveStatus(statuses, String(args.status));
			if (!status) return invalidStatus(statuses, args.status);
			if (!store.nodeIndex.get(nodeId)) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
				};
			}
			quiet(() => store.updateNodeStatus(nodeId, status));
			recordAgentLive(nodeId, args, store);
			appendAgentDrawerEvent("updateNodeStatus", nodeId, args, store, eventLog);
			return { ok: true, data: { ok: true } };
		}

		case "updateNodeType": {
			const nodeId = args.nodeId as string;
			if (!store.nodeIndex.get(nodeId)) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
				};
			}
			quiet(() => store.updateNodeType(nodeId, args.type as string));
			recordAgentLive(nodeId, args, store);
			appendAgentDrawerEvent("updateNodeType", nodeId, args, store, eventLog);
			return { ok: true, data: { ok: true } };
		}

		case "updateNodeNotes": {
			const nodeId = args.nodeId as string;
			if (!store.nodeIndex.get(nodeId)) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
				};
			}
			const next = nextNotes(
				store.nodeIndex.get(nodeId)?.notes,
				args.notes as string,
				args.mode,
			);
			quiet(() => store.updateNodeNotes(nodeId, next));
			recordAgentLive(nodeId, args, store);
			appendAgentDrawerEvent("updateNodeNotes", nodeId, args, store, eventLog);
			return { ok: true, data: { ok: true } };
		}

		// D-04: PATCH semantics — null=delete, unlisted preserved.
		case "updateNodeMetadata": {
			const nodeId = args.nodeId as string;
			const node = store.nodeIndex.get(nodeId);
			if (!node) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
				};
			}
			const patch = args.patch as Record<string, unknown | null>;
			const current = node.metadata ?? {};
			const next: Record<string, unknown> = { ...current };
			for (const [k, v] of Object.entries(patch)) {
				if (v === null) delete next[k];
				else next[k] = v;
			}
			quiet(() => store.updateNodeMetadata(nodeId, next));
			recordAgentLive(nodeId, args, store);
			appendAgentDrawerEvent(
				"updateNodeMetadata",
				nodeId,
				args,
				store,
				eventLog,
			);
			return { ok: true, data: { metadata: next } };
		}

		// v0.7 Phase 2 — atomic batch write (extracted to keep this dispatcher's
		// complexity flat; see handleUpdateNodesBatch above the dispatcher).
		case "updateNodes":
			return handleUpdateNodesBatch(args, store, useRoadmapStore, eventLog);

		case "checkNode":
			return checkNodeTool(args);

		case "moveNode": {
			const nodeId = args.nodeId as string;
			const newParentId = args.newParentId as string;
			// CR-01 (06-REVIEW): explicit self-move short-circuit BEFORE the store
			// call. Without this, moveNode({nodeId: X, newParentId: X}) silently
			// deleted node X (the store removes the node first, then can't find a
			// parent to insert under). Reflexive isDescendantOf (CR-02) catches the
			// same case below; this guard is defense-in-depth and produces a
			// clearer error path.
			if (nodeId === newParentId) {
				return {
					ok: false,
					error: "Cannot move a node onto itself.",
					code: "move_would_create_cycle",
				};
			}
			if (!store.nodeIndex.get(nodeId)) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
				};
			}
			if (!store.nodeIndex.get(newParentId)) {
				return {
					ok: false,
					error: `Parent node '${newParentId}' not found.`,
					code: "node_not_found",
				};
			}
			if (isDescendantOf(store.nodeIndex, nodeId, newParentId)) {
				return {
					ok: false,
					error: "Cannot move a node into its own subtree.",
					code: "move_would_create_cycle",
				};
			}
			quiet(() =>
				store.moveNode(
					nodeId,
					newParentId,
					args.position as number | undefined,
				),
			);
			recordAgentLive(nodeId, args, store);
			appendAgentDrawerEvent("moveNode", nodeId, args, store, eventLog);
			return { ok: true, data: { ok: true } };
		}

		// -------- DELETE TOOL --------
		case "deleteNode": {
			const nodeId = args.nodeId as string;
			const cascade = args.cascade === true;
			const node = store.nodeIndex.get(nodeId);
			if (!node) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
				};
			}
			const childCount = node.children?.length ?? 0;
			// Last-root check: nodeId is a top-level node AND there's only one
			// biome-ignore lint/style/noNonNullAssertion: schema null-checked above
			const isTopLevel = schema!.nodes.some((n) => n.id === nodeId);
			// biome-ignore lint/style/noNonNullAssertion: schema null-checked above
			if (isTopLevel && schema!.nodes.length === 1) {
				return {
					ok: false,
					error: "Cannot delete the last root node.",
					code: "cannot_delete_last_root",
					hint: "Add a sibling root node first, or close the file.",
				};
			}
			if (childCount > 0 && !cascade) {
				return {
					ok: false,
					error: `Node has ${childCount} children. Pass cascade:true to delete subtree.`,
					code: "cascade_required",
					data: { childCount },
				};
			}
			const result = quiet(() => store.deleteNode(nodeId));
			appendAgentDrawerEvent("deleteNode", nodeId, args, store, eventLog);
			return { ok: true, data: { deletedCount: result.deletedCount } };
		}

		// -------- FILE-LIFECYCLE TOOLS --------
		case "saveFile": {
			// Phase 3 EDIT-13 — triggerSave forces the autosave debouncer to flush.
			store.triggerSave();
			appendAgentDrawerEvent(
				"saveFile",
				LIFECYCLE_NODE_ID,
				args,
				store,
				eventLog,
			);
			return { ok: true, data: { ok: true } };
		}

		case "saveFileAs": {
			// Cycle agentRpcHandler → rpc → agentRpcHandler is broken at runtime by
			// this import; flagged by fallow's static graph only.
			const { electroview } = await import("../rpc");
			if (!electroview?.rpc) {
				return {
					ok: false,
					error: "Renderer RPC not ready.",
					code: "internal_error",
				};
			}
			// v0.8.2 A3: the same Save As the UI runs — dialog defaults, store
			// fields, linkedFiles reset and the A6 warning toast come along.
			const { saveAs } = await import("../hooks/useFileActions");
			const out = await saveAs();
			appendAgentDrawerEvent(
				"saveFileAs",
				LIFECYCLE_NODE_ID,
				args,
				useRoadmapStore.getState(),
				eventLog,
			);
			if (!out.filePath) {
				return {
					ok: false,
					error: "User cancelled save dialog.",
					code: "save_error",
					hint: "saveFileAs in v1 always opens a native dialog; the args.path argument is not used. The user picks the path interactively. Do not retry with the same path — instead surface the cancellation to the user, or call saveFile to write to the currently loaded path.",
				};
			}
			return { ok: true, data: { filePath: out.filePath } };
		}

		case "openFile": {
			const path = args.path as string;
			const { flushUnsavedEdits, requestAndApply } = await import(
				"../hooks/useFileActions"
			);
			// D-12: auto-flush pending autosave before opening. A save is complete
			// only when the state machine says saved AND its persisted dirty markers
			// still match; a concurrent edit must not satisfy this wait. The agent
			// never sees the UI's untitled-edits prompt: an untitled document is
			// flushed through the same autosave path (native Save As dialog).
			//
			// WR-04 (06-REVIEW): a timeout is a structured `autosave_timeout` error
			// rather than the generic `internal_error` from agentRequestHandler's
			// outer catch. The agent needs to know the previous file may not be
			// saved so it can call saveFile and retry.
			// schema guard: openFile is SCHEMA_OPTIONAL (v0.7 Phase 4) — with no
			// schema loaded there is nothing to flush, and waiting on an autosave
			// that can never fire would time out.
			if (
				useRoadmapStore.getState().schema &&
				hasUnsavedEdits(useRoadmapStore.getState()) &&
				!(await flushUnsavedEdits())
			) {
				return {
					ok: false,
					error:
						"Autosave did not complete within 5s. Previous file may be unsaved.",
					code: "autosave_timeout",
					hint: "Call saveFile manually before retrying openFile.",
					data: { detail: "autosave timeout" },
				};
			}

			// v0.8.2 A3: same queued load / conflict / rollback path as the UI, so
			// filePath, linkedFiles, window title and the recent list all follow.
			const outcome = await requestAndApply(path);
			if (!outcome.ok) {
				if (outcome.reason === "read_error") {
					return {
						ok: false,
						error: "Failed to read file.",
						code: "file_read_error",
						data: { errors: outcome.errors },
					};
				}
				const stale = useRoadmapStore.getState();
				return {
					ok: false,
					error: "Roadmap changed while the requested file was loading.",
					code: "stale_write",
					hint: "Wait for current edits to save, then retry openFile.",
					data: {
						currentRevision: stale.agentRevision,
						retry: true,
						backendBindingRestored:
							outcome.reason === "conflict"
								? outcome.backendBindingRestored
								: true,
					},
				};
			}
			const appliedStore = useRoadmapStore.getState();
			appendAgentDrawerEvent(
				"openFile",
				LIFECYCLE_NODE_ID,
				args,
				appliedStore,
				eventLog,
			);
			return {
				ok: true,
				data: { filePath: outcome.filePath, schema: appliedStore.schema },
			};
		}

		// -------- VIEWPORT TOOLS --------
		case "cameraFitView": {
			// No node target — viewport-only. Schema-required gate already
			// passed above (SCHEMA_OPTIONAL excludes this tool, so a roadmap
			// must be loaded for the bounding box to mean anything).
			store.fitView();
			appendAgentDrawerEvent(
				"cameraFitView",
				LIFECYCLE_NODE_ID,
				args,
				store,
				eventLog,
			);
			return { ok: true, data: { ok: true } };
		}

		case "revealNode": {
			// Select the node, expand its ancestors and centre the camera on it;
			// the side panel follows the selection. Bun raises the window after.
			const nodeId = args.nodeId as string;
			if (!store.nodeIndex.has(nodeId)) {
				return {
					ok: false,
					error: `Node '${nodeId}' not found.`,
					code: "node_not_found",
					hint: "Call getRoadmap or findNodes to discover node IDs.",
				};
			}
			const { requestNodeFocus } = await import("../lib/focusRequest");
			requestNodeFocus(nodeId, { align: "center", select: true });
			appendAgentDrawerEvent("revealNode", nodeId, args, store, eventLog);
			return { ok: true, data: { ok: true } };
		}

		// -------- DEFAULT --------
		default:
			return {
				ok: false,
				error: `Unknown agent tool: '${tool}'.`,
				code: "unknown_tool",
				hint: "Update the plugin to a version that matches the app.",
			};
	}
}
