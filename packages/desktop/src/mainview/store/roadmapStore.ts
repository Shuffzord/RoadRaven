import type { RawNodeDatum } from "react-d3-tree";
import { create } from "zustand";
import type { NodeCheck } from "../../../../../packages/core/src/check";
import {
	applyGitPatch,
	type GitLinkPatch,
} from "../../../../../packages/core/src/gitLink";
import type {
	GitLink,
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import {
	defaultStatusFor,
	isDeclaredStatus,
	isKnownStatus,
	NEW_ROADMAP_STATUS_CONFIG,
} from "../../../../../packages/core/src/statusCategory";
import {
	focusTargetOf,
	type HistoryDirection,
	type HistoryEntry,
	isApplicable,
	type LinkState,
	statusesWrittenBy,
	type UnstampedEntry,
} from "../lib/historyEntries";
import { indentTarget, outdentTarget } from "../lib/treeEdits";
import { findParentAndIndex, isDescendantOf } from "../lib/treeWalk";
import {
	parseSubtree,
	refreshNodeIds,
	serializeSubtree,
	withKnownStatuses,
} from "./clipboard";
import { useHistoryStore } from "./historyStore";
import { useToastStore } from "./toastStore";

// Re-exported so existing importers (useKeyboardRouter.ts,
// useCanvasFocusController.ts, tests) keep working unchanged — the
// definition itself lives in lib/treeWalk.ts (v0.8.4 Phase 5), which is also
// where lib/treeEdits.ts gets it, so the store no longer needs to be on the
// import path for a pure tree lookup.
export { findParentAndIndex };

// D-14 / D-15: a node is "live" if it received an event within this window.
// Used by both isNodeLive (action) and useIsNodeLive (hook) — keep in one place.
const LIVE_WINDOW_MS = 30_000;

/**
 * Convert a RoadmapNode to a react-d3-tree RawNodeDatum.
 * Maps title -> name and stores all custom data in attributes.
 */
export function toTreeDatum(node: RoadmapNode): RawNodeDatum {
	return {
		name: node.title,
		attributes: {
			id: node.id,
			status: node.status,
			type: node.type ?? "",
			notes: node.notes ?? "",
			createdAt: node.createdAt ?? "",
			updatedAt: node.updatedAt ?? "",
		},
		children: node.children?.map(toTreeDatum),
	};
}

/**
 * Flatten a tree of RoadmapNodes into a Map keyed by node.id.
 * Used for O(1) lookups during in-place status updates.
 */
export function buildNodeIndex(nodes: RoadmapNode[]): Map<string, RoadmapNode> {
	const index = new Map<string, RoadmapNode>();

	function walk(nodeList: RoadmapNode[]): void {
		for (const node of nodeList) {
			index.set(node.id, node);
			if (node.children) {
				walk(node.children);
			}
		}
	}

	walk(nodes);
	return index;
}

/**
 * Pre-order DFS collection of node ids whose `title` contains `query`
 * (case-insensitive substring); `notes` are searched too when `scope.notes`
 * is set. Returns [] for blank queries. The traversal order mirrors the
 * visual top-to-bottom ordering of siblings so Enter/F3 cycling reads as
 * "next match down the tree".
 */
export function collectSearchMatches(
	nodes: RoadmapNode[],
	query: string,
	scope: { notes: boolean },
): string[] {
	const needle = query.trim().toLowerCase();
	if (needle === "") return [];
	const out: string[] = [];

	function walk(list: RoadmapNode[]): void {
		for (const node of list) {
			const title = node.title.toLowerCase();
			const notes = scope.notes ? (node.notes ?? "").toLowerCase() : "";
			if (title.includes(needle) || notes.includes(needle)) {
				out.push(node.id);
			}
			if (node.children) walk(node.children);
		}
	}

	walk(nodes);
	return out;
}

/**
 * Top-down list of ancestor ids for `nodeId` (root first, excluding the node
 * itself). Empty when the node is at root level or not found. Used to expand
 * collapsed ancestors before panning a search match into view.
 */
export function getAncestorPath(
	nodes: RoadmapNode[],
	nodeId: string,
): string[] {
	const path: string[] = [];
	const seen = new Set<string>();
	let current = nodeId;
	// Bounded by tree depth; findParentAndIndex is O(n) so this is O(depth*n)
	// — fine for the modest trees RoadRaven targets and only runs on match step.
	// The `seen` guard is defensive: a malformed (cyclic) schema would otherwise
	// loop forever and hang the renderer.
	while (true) {
		if (seen.has(current)) break;
		seen.add(current);
		const found = findParentAndIndex(nodes, current);
		if (!found?.parent) break;
		path.unshift(found.parent.id);
		current = found.parent.id;
	}
	return path;
}

// ----------------------------------------------------------------------------
// Internal helpers -- tree walking + node construction
// ----------------------------------------------------------------------------

type NewNodeOptions = {
	status?: string;
	type?: string;
	notes?: string;
	metadata?: Record<string, unknown>;
	git?: GitLink;
	check?: NodeCheck;
	liveEvent?: {
		lastEventAt: number;
		source?: string;
		meta?: Record<string, unknown>;
	};
};

/** What updateNodeGit answers. */
export type GitWriteResult =
	| { ok: true; changed: string[] }
	| { ok: false; field: string; value: unknown };

// Conditional fields keep node creation atomic without follow-up mutations.
// fallow-ignore-next-line complexity
function makeNewNode(
	schema: RoadmapSchema,
	title = "Untitled",
	id?: string,
	options?: NewNodeOptions,
): RoadmapNode {
	const now = new Date().toISOString();
	const node: RoadmapNode = {
		id: id ?? crypto.randomUUID(),
		title,
		status: options?.status ?? defaultStatusFor(schema, "open"),
		...(options?.type === undefined ? {} : { type: options.type }),
		...(options?.notes === undefined ? {} : { notes: options.notes }),
		...(options?.metadata === undefined ? {} : { metadata: options.metadata }),
		...(options?.check === undefined ? {} : { check: options.check }),
		createdAt: now,
		updatedAt: now,
	};
	writeGitInPlace(node, options?.git, now);
	return node;
}

/** Whether two JSON values are equal; object key order does not matter. */
function sameValue(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	const other = b as Record<string, unknown>;
	const entries = Object.entries(a);
	return (
		entries.length === Object.keys(b).length &&
		entries.every(([k, v]) => k in other && sameValue(v, other[k]))
	);
}

/** The keys whose values differ between two objects, as `<prefix>.<key>`. */
function changedKeys(
	prefix: string,
	before: Record<string, unknown> = {},
	after: Record<string, unknown> = {},
): string[] {
	return Object.keys({ ...before, ...after })
		.filter((key) => !sameValue(before[key], after[key]))
		.map((key) => `${prefix}.${key}`);
}

/**
 * v0.9.3: the one writer of `node.git` (in place). Sets the link, or removes
 * the key when `git` is undefined, and stamps updatedAt when it changed.
 * Returns the changed keys as `git.<key>`. Callers get `git` from
 * applyGitPatch, which also gives the metadata without the legacy keys.
 */
function writeGitInPlace(
	node: RoadmapNode,
	git: GitLink | undefined,
	now: string,
): string[] {
	const changed = changedKeys("git", node.git, git);
	if (changed.length === 0) return changed;
	if (git === undefined) delete node.git;
	else node.git = git;
	node.updatedAt = now;
	return changed;
}

/** Set the node's check in place, or remove it with null; undefined keeps it. */
function writeCheckInPlace(
	node: RoadmapNode,
	check: NodeCheck | null | undefined,
	now: string,
): string[] {
	if (check === undefined) return [];
	if (sameValue(node.check, check ?? undefined)) return [];
	if (check) node.check = check;
	else delete node.check;
	node.updatedAt = now;
	return ["check"];
}

/**
 * v0.7 Phase 2 (batch updateNodes): apply one batch item to a node IN PLACE.
 * Mirrors the single-item updateNodeStatus/Notes/Metadata mutations, including
 * their no-op short-circuits and updatedAt rules (status changes do not touch
 * updatedAt; notes/metadata do). Returns the names of the fields that actually
 * changed; metadata is compared by value.
 */
function applyNodePatchInPlace(
	node: RoadmapNode,
	patch: {
		status?: string;
		notes?: string;
		metadata?: Record<string, unknown>;
		git?: GitLink | null;
		check?: NodeCheck | null;
	},
	now: string,
): string[] {
	const changed: string[] = [];
	if (patch.status !== undefined && node.status !== patch.status) {
		node.status = patch.status as RoadmapNode["status"];
		changed.push("status");
	}
	if (patch.notes !== undefined && node.notes !== patch.notes) {
		node.notes = patch.notes;
		node.updatedAt = now;
		changed.push("notes");
	}
	if (patch.git !== undefined) {
		changed.push(...writeGitInPlace(node, patch.git ?? undefined, now));
	}
	changed.push(...writeCheckInPlace(node, patch.check, now));
	if (patch.metadata !== undefined) {
		const keys = changedKeys("metadata", node.metadata, patch.metadata);
		if (keys.length > 0) {
			node.metadata = patch.metadata;
			node.updatedAt = now;
			changed.push(...keys);
		}
	}
	return changed;
}

function countSubtree(node: RoadmapNode): number {
	let count = 1;
	if (node.children) {
		for (const c of node.children) count += countSubtree(c);
	}
	return count;
}

/**
 * Immutably replace the children array under a specific parent (or root-level
 * if parentId is null). Returns a new root array sharing sibling references
 * outside the mutated path.
 */
function immutablyReplaceArray(
	nodes: RoadmapNode[],
	parentId: string | null,
	mutator: (arr: RoadmapNode[]) => RoadmapNode[],
): RoadmapNode[] {
	if (parentId === null) {
		return mutator(nodes);
	}
	return nodes.map((node) => {
		if (node.id === parentId) {
			return { ...node, children: mutator(node.children ?? []) };
		}
		if (node.children) {
			const replaced = immutablyReplaceArray(node.children, parentId, mutator);
			if (replaced !== node.children) {
				return { ...node, children: replaced };
			}
		}
		return node;
	});
}

/**
 * Immutably insert `node` at `index` under `parentId` (root level when null).
 * The one insertion path: the create mutations and undo/redo re-inserts
 * (v0.8.4 Phase 6) all go through it.
 */
function insertAt(
	nodes: RoadmapNode[],
	parentId: string | null,
	index: number,
	node: RoadmapNode,
): RoadmapNode[] {
	return immutablyReplaceArray(nodes, parentId, (arr) => {
		const copy = [...arr];
		copy.splice(index, 0, node);
		return copy;
	});
}

/**
 * Record a user edit in the undo history (v0.8.4 Phase 6). A no-op inside
 * `withoutHistory` — the agent dispatcher and undo/redo themselves.
 */
function record(entry: UnstampedEntry): void {
	useHistoryStore.getState().push({ ...entry, at: Date.now() } as HistoryEntry);
}

/**
 * Record a move (a null parent is the root level). A move that lands where
 * it started is not recorded.
 */
function recordMove(
	nodeId: string,
	from: { parentId: string | null; index: number },
	to: { parentId: string | null; index: number },
): void {
	if (from.parentId === to.parentId && from.index === to.index) return;
	record({
		kind: "move",
		nodeId,
		fromParentId: from.parentId,
		fromIndex: from.index,
		toParentId: to.parentId,
		toIndex: to.index,
	});
}

/**
 * Whether `nodeId` may move under `newParentId` (null = root level): the
 * parent exists and is not inside the moved node's own subtree. That also
 * keeps at least one root: a sole root's subtree is the whole tree.
 */
function canMoveUnder(
	nodeIndex: ReadonlyMap<string, RoadmapNode>,
	nodeId: string,
	newParentId: string | null,
): boolean {
	if (newParentId === null) return true;
	return (
		nodeIndex.has(newParentId) &&
		!isDescendantOf(nodeIndex, nodeId, newParentId)
	);
}

/** The in-place fields an undo can edit; each is also its history kind. */
type FieldKey = "status" | "type" | "metadata" | "notes";

/** Write `value` into `node[key]`; `undefined` removes the key entirely. */
function writeField<K extends FieldKey>(
	node: RoadmapNode,
	key: K,
	value: RoadmapNode[K],
): void {
	if (value === undefined) Reflect.deleteProperty(node, key);
	else node[key] = value;
}

/**
 * Immutably update a specific node in the tree via updater (for renameNode).
 */
function immutablyUpdateNode(
	nodes: RoadmapNode[],
	nodeId: string,
	updater: (n: RoadmapNode) => RoadmapNode,
): RoadmapNode[] {
	return nodes.map((node) => {
		if (node.id === nodeId) {
			return updater(node);
		}
		if (node.children) {
			const replaced = immutablyUpdateNode(node.children, nodeId, updater);
			if (replaced !== node.children) {
				return { ...node, children: replaced };
			}
		}
		return node;
	});
}

export type SaveState =
	| "saved"
	| "saving"
	| "error-retrying"
	| "error-manual"
	| "error-modal";

/**
 * Warning 8 derived-dirty condition. Unsaved edits exist iff the current
 * dataKey/statusTick diverges from the last values that were successfully
 * saved to disk. Plan 04c's external-edit toast reads this.
 */
export function hasUnsavedEdits(state: {
	dataKey: string;
	lastSavedDataKey: string;
	statusTick: number;
	lastSavedStatusTick: number;
}): boolean {
	return (
		state.dataKey !== state.lastSavedDataKey ||
		state.statusTick !== state.lastSavedStatusTick
	);
}

interface RoadmapState {
	// Document data
	schema: RoadmapSchema | null;
	filePath: string | null;
	treeData: RawNodeDatum | null;
	dataKey: string;
	nodeIndex: Map<string, RoadmapNode>;
	/** Optimistic-lock token exposed to agents. Separate from persisted schema revision. */
	agentRevision: number;

	// UI state
	selectedNodeId: string | null;
	focusedNodeId: string | null;
	layoutOrientation: "TB" | "LR";
	isPanelPinned: boolean;

	// --- Node search (header search box) ------------------------------------
	/** Current search query (raw, untrimmed). Empty string means no active search. */
	searchQuery: string;
	/** Ordered (pre-order DFS) ids of nodes matching searchQuery. */
	searchMatchIds: string[];
	/** Index into searchMatchIds of the "current" match the camera follows.
	 *  -1 when there are no matches. */
	searchCurrentIndex: number;
	/** v0.8.2: also match `notes`. A persisted preference, not document state,
	 *  so loadSchema/closeSchema leave it alone. */
	searchInNotes: boolean;

	// Viewport state for Fit View
	translate: { x: number; y: number };
	zoomLevel: number;

	// Schema validation errors
	schemaErrors: Array<{ path: string; message: string; code: string }>;

	// Status change counter — incremented on updateNodeStatus to trigger re-renders
	statusTick: number;

	// Pending delete confirmation (non-leaf delete)
	pendingConfirmation: {
		nodeId: string;
		nodeTitle: string;
		deletedCount: number;
	} | null;

	// In-memory clipboard buffer fallback (A2)
	lastCopiedSubtree: RoadmapNode | null;

	// --- Plan 03-04b: Save state machine ------------------------------------
	saveState: SaveState;
	lastSaveError: { message: string; attemptedAt: number } | null;
	failureCount: number;
	// Warning 8: snapshots of dataKey/statusTick as of the last successful save.
	// Used by hasUnsavedEdits() — replaces rejected never-set write-flag design.
	lastSavedDataKey: string;
	lastSavedStatusTick: number;
	externalEditPending: { path: string } | null;
	autosavePaused: boolean;

	// --- Plan 03-04c: File > New (EDIT-17) ----------------------------------
	isUntitled: boolean;
	/** Browser mode: the host's untitled roadmap has work in it that is in no
	 *  file (DocSnapshot.unsaved), an agent's or another tab's. This tab has no
	 *  unsaved edit of its own for it, so the guard asks on its account
	 *  (ensureSafeToDiscard). Always false in the desktop app. */
	hostUnsaved: boolean;

	// --- v0.8.2 file UX -----------------------------------------------------
	/** Absolute paths of the ownership-split companion files of the open
	 * roadmap (root excluded). Empty for a single-file roadmap. */
	linkedFiles: string[];
	/** Untitled-with-edits prompt (A1). Set by ensureSafeToDiscard, rendered
	 * by DiscardChangesDialog; the dialog resolves with the user's choice. */
	pendingDiscard: {
		resolve: (choice: "save" | "discard" | "cancel") => void;
	} | null;

	// --- Plan 04-03: Live event state (PLUG-03, PLUG-04) --------------------
	/** Per-node live event metadata — populated by applyEventBatch. */
	liveEventMeta: Record<
		string,
		{ lastEventAt: number; source?: string; meta?: Record<string, unknown> }
	>;
	/** Bumped by applyEventBatch (once per batch, not per node). Used by subscribers
	 * to re-render live status without touching dataKey. */
	liveTick: number;

	// Actions -- structural (increment dataKey)
	loadSchema: (
		schema: RoadmapSchema,
		filePath: string | null,
		linkedFiles?: string[],
	) => void;
	reloadSchema: (schema: RoadmapSchema) => void;
	newUntitledSchema: () => void;
	/** v0.8.2 A2 Close File: back to the no-file (Welcome) state. */
	closeSchema: () => void;
	/**
	 * Take a version of the open document that came from outside this store
	 * (browser mode: a tab's edit on the host, the host's state in a tab). One
	 * notification sets `schema` as given, the fields every new tree replaces
	 * with it (treeData, nodeIndex, dataKey, the search matches) and what
	 * `also` returns for them. Revisions, selection and the save marks are the
	 * caller's: whose version this is decides them. Nothing enters the undo ring.
	 */
	adoptSchema: (
		schema: RoadmapSchema,
		also?: (
			tree: Pick<RoadmapState, "dataKey" | "nodeIndex">,
		) => Partial<RoadmapState>,
	) => void;
	addChild: (
		parentId: string,
		title?: string,
		id?: string,
		options?: NewNodeOptions,
	) => string | null;
	addSiblingAbove: (nodeId: string) => string | null;
	addSiblingBelow: (nodeId: string) => string | null;
	deleteNode: (nodeId: string) => { deletedCount: number };
	requestDelete: (nodeId: string) => void;
	confirmDelete: () => void;
	cancelDelete: () => void;
	duplicateNode: (nodeId: string) => string | null;
	moveNodeUp: (nodeId: string) => void;
	moveNodeDown: (nodeId: string) => void;
	/** `newParentId` null moves to the root level. No-op for an unknown
	 *  node or parent, or a parent inside the node's own subtree. */
	moveNode: (
		nodeId: string,
		newParentId: string | null,
		position?: number,
	) => void;
	/** v0.8.4 Phase 5: make nodeId the last child of its previous sibling. No-op (see lib/treeEdits.ts) when there is none. */
	indentNode: (nodeId: string) => void;
	/** v0.8.4 Phase 5: move nodeId out to right after its parent. No-op (see lib/treeEdits.ts) when the parent is a root. */
	outdentNode: (nodeId: string) => void;
	renameNode: (nodeId: string, title: string) => void;

	// Actions -- undo/redo of the user's own edits (v0.8.4 Phase 6)
	/** Undo the newest user edit (stale entries are skipped). Focuses and
	 *  selects the affected node and returns its id for the caller to reveal
	 *  via requestNodeFocus, or null when nothing was undone. */
	undo: () => string | null;
	/** Redo the newest undone edit. Same contract as `undo`. */
	redo: () => string | null;

	// Actions -- in-place (no dataKey change)
	updateNodeStatus: (nodeId: string, status: string) => void;
	// `undefined` removes the field (undo of its first assignment).
	updateNodeType: (nodeId: string, type: string | undefined) => void;
	updateNodeMetadata: (
		nodeId: string,
		metadata: Record<string, unknown> | undefined,
	) => void;
	updateNodeNotes: (nodeId: string, notes: string | undefined) => void;
	/** v0.7 Phase 2 (batch updateNodes): apply many in-place item updates as ONE
	 *  logical change — single revision bump + single statusTick bump. Items are
	 *  pre-validated by the caller (agentRpcHandler batch gate); unknown nodeIds
	 *  are skipped defensively. `metadata` is the FINAL object per node (D-04
	 *  patch-merge happens in the caller). Keeps the D-02 no-clone contract:
	 *  in-place mutation, no treeData ref change, no dataKey bump. Returns the
	 *  changed field names of each item, in input order. `git` is the FINAL
	 *  link from applyGitPatch and `check` the whole check (null removes it). */
	updateNodesBatch: (
		updates: Array<{
			nodeId: string;
			status?: string;
			notes?: string;
			metadata?: Record<string, unknown>;
			git?: GitLink | null;
			check?: NodeCheck | null;
		}>,
	) => string[][];
	/** v0.9.3: write a node's branch / pull request link — the agents' patch
	 *  (a null value deletes that key, null removes the link), landing on
	 *  readGitLink(node); the node's legacy metadata link keys go in the same
	 *  write. One revision bump, none when nothing changed. A change is one
	 *  undo step (link and metadata together); agents call it inside
	 *  withoutHistory. Returns the changed field names, or the refused field
	 *  and value with nothing written. */
	updateNodeGit: (nodeId: string, patch: GitLinkPatch | null) => GitWriteResult;
	/** st-editor: replace the roadmap's status list (the status list window's
	 *  Save; parseStatusListText validated it). An empty list removes the key,
	 *  so the roadmap is back on the built-in four. In place like a notes edit:
	 *  one statusTick + revision bump. Not undoable, and it clears history: an
	 *  older step could put a node back on a status the list no longer has. */
	setStatusConfig: (list: NonNullable<RoadmapSchema["statusConfig"]>) => void;
	setSelectedNode: (id: string | null) => void;
	setFocusedNode: (id: string | null) => void;
	setLayout: (orientation: "TB" | "LR") => void;

	// --- Node search actions -------------------------------------------------
	/** Set the query, recompute matches over titles (+ notes when
	 *  searchInNotes; case-insensitive), and reset the current index to the
	 *  first match (or -1 when none). */
	setSearchQuery: (query: string) => void;
	/** Widen/narrow the search to notes and recompute the current query's
	 *  matches, keeping the current match when it survives. */
	setSearchInNotes: (value: boolean) => void;
	/** Move the current match by `delta` (+1 next, -1 prev) with wraparound.
	 *  No-op when there are no matches. */
	stepSearchMatch: (delta: number) => void;
	/** Clear query, matches and index. */
	clearSearch: () => void;
	/** Selector: id of the current search match, or null when none. */
	getCurrentSearchMatchId: () => string | null;
	getSelectedNode: () => RoadmapNode | undefined;
	getNodeCount: () => number;

	// Clipboard actions
	copySubtreeToClipboard: (nodeId: string) => Promise<void>;
	pasteFromClipboard: (parentId: string | null) => Promise<string | null>;

	// Viewport actions
	fitView: () => void;
	requestZoom: (direction: "in" | "out") => void;
	setTranslate: (translate: { x: number; y: number }) => void;
	setZoomLevel: (zoom: number) => void;
	setViewport: (translate: { x: number; y: number }, zoom: number) => void;

	// Schema error actions
	setSchemaErrors: (
		errors: Array<{ path: string; message: string; code: string }>,
	) => void;

	// --- Plan 03-04b: Save state machine actions ----------------------------
	setSaveState: (state: SaveState, errorMsg?: string) => void;
	setExternalEdit: (path: string | null) => void;
	resolveExternalEdit: (action: "reload" | "keep") => void;
	triggerSave: () => void;

	// --- Plan 04-03: Live event actions (PLUG-03, PLUG-04) ------------------
	/** Apply a batch of status updates in a single set() — preserves dataKey. */
	applyEventBatch: (
		updates: Array<{
			nodeId: string;
			status: string;
			meta?: Record<string, unknown>;
			source?: string;
			lastEventAt: number;
		}>,
	) => void;
	/** Bump liveTick (called by a 1Hz setInterval in App.tsx) so live selectors re-evaluate. */
	bumpLiveTick: () => void;
	/** Selector: true iff a live event was received for nodeId within the last 30s. */
	isNodeLive: (nodeId: string) => boolean;
	/** Record a live event source/meta for nodeId without changing status.
	 *  Used by the agent dispatcher so every agent-driven mutation lights the
	 *  in-canvas pulse + plugin glyph (not just status changes). No-ops when
	 *  the node doesn't exist (e.g., after a delete). */
	recordLiveSource: (
		nodeId: string,
		source: string | undefined,
		meta?: Record<string, unknown>,
	) => void;
}

export const INITIAL_STATE = {
	schema: null as RoadmapSchema | null,
	filePath: null as string | null,
	treeData: null as RawNodeDatum | null,
	dataKey: "0",
	nodeIndex: new Map<string, RoadmapNode>(),
	agentRevision: 0,
	selectedNodeId: null as string | null,
	focusedNodeId: null as string | null,
	layoutOrientation: "TB" as const,
	isPanelPinned: false,
	searchQuery: "",
	searchMatchIds: [] as string[],
	searchCurrentIndex: -1,
	searchInNotes: false,
	translate: { x: 400, y: 50 },
	zoomLevel: 0.8,
	schemaErrors: [] as Array<{ path: string; message: string; code: string }>,
	statusTick: 0,
	pendingConfirmation: null as {
		nodeId: string;
		nodeTitle: string;
		deletedCount: number;
	} | null,
	lastCopiedSubtree: null as RoadmapNode | null,
	// Plan 03-04b save state machine
	saveState: "saved" as SaveState,
	lastSaveError: null as { message: string; attemptedAt: number } | null,
	failureCount: 0,
	lastSavedDataKey: "0",
	lastSavedStatusTick: 0,
	externalEditPending: null as { path: string } | null,
	autosavePaused: false,
	// Plan 03-04c File > New
	isUntitled: false,
	hostUnsaved: false,
	// v0.8.2 file UX
	linkedFiles: [] as string[],
	pendingDiscard: null as {
		resolve: (choice: "save" | "discard" | "cancel") => void;
	} | null,
	// Plan 04-03 live event state
	liveEventMeta: {} as Record<
		string,
		{ lastEventAt: number; source?: string; meta?: Record<string, unknown> }
	>,
	liveTick: 0,
};

export const useRoadmapStore = create<RoadmapState>((set, get) => {
	/**
	 * Apply a structural mutation to schema.nodes: rebuild nodeIndex + treeData,
	 * bump dataKey. All mutations that change tree structure call this.
	 */
	function bumpStructural(
		nextNodes: RoadmapNode[],
		options?: {
			preserveNodeIndex?: boolean;
			liveEvent?: NonNullable<NewNodeOptions["liveEvent"]> & {
				nodeId: string;
			};
		},
	): void {
		const state = get();
		const revisions = advanceRevisions(nextNodes);
		if (!revisions) return;
		const treeData = nextNodes[0] ? toTreeDatum(nextNodes[0]) : null;
		const nextKey = String(Number(state.dataKey) + 1);
		const searchPatch = searchStateForTree(nextNodes);
		const livePatch = options?.liveEvent
			? {
					liveEventMeta: {
						...state.liveEventMeta,
						[options.liveEvent.nodeId]: {
							lastEventAt: options.liveEvent.lastEventAt,
							source: options.liveEvent.source,
							meta: options.liveEvent.meta,
						},
					},
				}
			: {};
		if (options?.preserveNodeIndex) {
			// Refresh entries in place so Map identity stays stable (React memo
			// consumers) while `.get(id).children` reflects the reordered tree.
			const existingIndex = state.nodeIndex;
			existingIndex.clear();
			for (const [id, node] of buildNodeIndex(nextNodes)) {
				existingIndex.set(id, node);
			}
			set({
				...revisions,
				treeData,
				dataKey: nextKey,
				...searchPatch,
				...livePatch,
			});
		} else {
			set({
				...revisions,
				treeData,
				dataKey: nextKey,
				nodeIndex: buildNodeIndex(nextNodes),
				...searchPatch,
				...livePatch,
			});
		}
	}

	// Advance the persisted mutation counter and calculate the next agent token.
	// Callers publish that token in their existing set() so each mutation remains
	// one atomic store notification and status-only paths preserve references.
	function advanceRevisions(
		nodes?: RoadmapNode[],
	): { schema: RoadmapSchema; agentRevision: number } | null {
		const state = get();
		if (!state.schema) return null;
		return {
			schema: {
				...state.schema,
				...(nodes === undefined ? {} : { nodes }),
				revision: (state.schema.revision ?? 0) + 1,
			},
			agentRevision: state.agentRevision + 1,
		};
	}

	// An active search holds match ids computed at query time. A structural
	// mutation (add/delete/rename/move) can delete a matched node or change what
	// matches — leaving stale ids that would drive the camera/selection to a
	// node that no longer exists. Recompute from the mutated tree, keeping the
	// camera on the same match when it survives and otherwise clamping the index
	// back into range. Called from bumpStructural (the structural chokepoint).
	function searchStateForTree(nextNodes: RoadmapNode[]): {
		searchMatchIds?: string[];
		searchCurrentIndex?: number;
	} {
		const { searchQuery, searchCurrentIndex, searchMatchIds, searchInNotes } =
			get();
		if (searchQuery.trim() === "") return {};
		const matches = collectSearchMatches(nextNodes, searchQuery, {
			notes: searchInNotes,
		});
		const survivor = matches.indexOf(searchMatchIds[searchCurrentIndex] ?? "");
		const nextIndex =
			matches.length === 0
				? -1
				: survivor >= 0
					? survivor
					: Math.min(Math.max(searchCurrentIndex, 0), matches.length - 1);
		return { searchMatchIds: matches, searchCurrentIndex: nextIndex };
	}

	/** New sibling right above (offset 0) or below (offset 1) `nodeId`. */
	function addSibling(nodeId: string, offset: 0 | 1): string | null {
		const schema = get().schema;
		if (!schema) return null;
		const nodes = schema.nodes;
		const found = findParentAndIndex(nodes, nodeId);
		if (!found) return null;
		const newNode = makeNewNode(schema);
		const parentId = found.parent ? found.parent.id : null;
		const index = found.index + offset;
		bumpStructural(insertAt(nodes, parentId, index, newNode));
		record({ kind: "create", parentId, index, subtree: newNode });
		return newNode.id;
	}

	/** Children under `parentId` (root-level count when null). */
	function childCount(parentId: string | null): number {
		if (parentId === null) return get().schema?.nodes.length ?? 0;
		return get().nodeIndex.get(parentId)?.children?.length ?? 0;
	}

	// v0.8.4 Phase 6: run one history entry through the existing mutations
	// (historyStore.step holds the withoutHistory scope around it).
	const runEntry: {
		[K in HistoryEntry["kind"]]: (
			e: Extract<HistoryEntry, { kind: K }>,
		) => void;
	} = {
		create: (e) =>
			bumpStructural(
				insertAt(get().schema?.nodes ?? [], e.parentId, e.index, e.subtree),
			),
		delete: (e) => {
			get().deleteNode(e.subtree.id);
		},
		move: (e) => get().moveNode(e.nodeId, e.toParentId, e.toIndex),
		rename: (e) => get().renameNode(e.nodeId, e.after),
		// Straight to the field: undo restores what the node had, also a status
		// the roadmap's list does not declare (lenient on load).
		status: (e) => editField(e.nodeId, "status", e.after),
		// An `undefined` after removes the field again (writeField).
		type: (e) => get().updateNodeType(e.nodeId, e.after),
		metadata: (e) => get().updateNodeMetadata(e.nodeId, e.after),
		notes: (e) => get().updateNodeNotes(e.nodeId, e.after),
		git: (e) => {
			writeLink(e.nodeId, e.after);
		},
	};

	/** Write a node's link and its metadata patch as one in-place batch item. */
	function writeLink(nodeId: string, link: LinkState): string[] {
		let metadata: Record<string, unknown> | undefined;
		if (link.metadata) {
			metadata = { ...get().nodeIndex.get(nodeId)?.metadata };
			for (const [key, value] of Object.entries(link.metadata)) {
				if (value === null) delete metadata[key];
				else metadata[key] = value;
			}
		}
		const [changed] = get().updateNodesBatch([
			{ nodeId, git: link.git ?? null, metadata },
		]);
		return changed;
	}

	/**
	 * The one in-place field edit: capture before, mutate the node object in
	 * place, bump statusTick + revisions, record. D-02: no dataKey bump and
	 * no treeData clone. Status edits leave updatedAt alone; the rest stamp it.
	 */
	function editField<K extends FieldKey>(
		nodeId: string,
		key: K,
		value: RoadmapNode[K],
	): void {
		const node = get().nodeIndex.get(nodeId);
		if (!node || node[key] === value) return;
		const before = node[key];
		writeField(node, key, value);
		if (key !== "status") node.updatedAt = new Date().toISOString();
		set({
			statusTick: get().statusTick + 1,
			...advanceRevisions(),
		});
		// `kind` and the field key are the same string; TS cannot correlate
		// them through the generic.
		record({ kind: key, nodeId, before, after: value } as UnstampedEntry);
	}

	// The status an undo/redo step was skipped for, for one notice per step.
	let skippedForStatus: string | null = null;

	function applyHistoryEffect(effect: HistoryEntry): boolean {
		if (!isApplicable(effect, get().nodeIndex)) return false;
		// The status list can change under the history (browser mode: another
		// tab's edit). A step back onto a status it no longer has would make a
		// roadmap that cannot be saved: stale, like a step on a removed node.
		const list = { statusConfig: get().schema?.statusConfig };
		const lost = statusesWrittenBy(effect).find(
			(status) => !isKnownStatus(list, status),
		);
		if (lost !== undefined) {
			skippedForStatus = lost;
			return false;
		}
		runEntry[effect.kind](effect as never);
		return true;
	}

	// The logical half of requestNodeFocus happens here; lib/focusRequest.ts
	// imports this store, so the caller dispatches the reveal.
	function stepHistory(direction: HistoryDirection): string | null {
		skippedForStatus = null;
		const effect = useHistoryStore
			.getState()
			.step(direction, applyHistoryEffect);
		if (skippedForStatus !== null) {
			useToastStore.getState().pushToast({
				type: "file_info",
				source: "history",
				detail: `${direction === "undo" ? "Undo" : "Redo"} skipped a step: it needs the status "${skippedForStatus}", which this roadmap no longer has.`,
			});
		}
		const target = effect ? focusTargetOf(effect) : null;
		if (!target || !get().nodeIndex.has(target)) return null;
		set({ focusedNodeId: target, selectedNodeId: target });
		return target;
	}

	return {
		...INITIAL_STATE,

		// Load and reload intentionally publish the same reset contract.
		// fallow-ignore-next-line code-duplication
		loadSchema: (schema, filePath, linkedFiles = []) => {
			const treeData = schema.nodes[0] ? toTreeDatum(schema.nodes[0]) : null;
			const nodeIndex = buildNodeIndex(schema.nodes);
			const nextKey = String(Number(get().dataKey) + 1);
			// Loading invalidates prior agent reads without modifying the persisted
			// schema payload merely because it was opened.
			const agentRevision =
				Math.max(schema.revision ?? 0, get().agentRevision) + 1;
			set({
				schema: { ...schema },
				agentRevision,
				filePath,
				treeData,
				nodeIndex,
				dataKey: nextKey,
				statusTick: 0,
				// RC9: a different file's ids can never be the target here, so the
				// selection goes with the focus.
				focusedNodeId: null,
				selectedNodeId: null,
				searchQuery: "",
				searchMatchIds: [],
				searchCurrentIndex: -1,
				pendingConfirmation: null,
				saveState: "saved",
				lastSaveError: null,
				failureCount: 0,
				externalEditPending: null,
				autosavePaused: false,
				lastSavedDataKey: nextKey,
				lastSavedStatusTick: 0,
				liveEventMeta: {},
				// EDIT-17: a normal disk-backed load is by definition NOT untitled
				isUntitled: false,
				linkedFiles,
			});
			useHistoryStore.getState().clear();
		},

		closeSchema: () => {
			// Everything document-bound goes; camera, layout, panel pin and the
			// clipboard buffer are session state and survive. lastSaved* track
			// the current keys so hasUnsavedEdits() is false on the Welcome screen.
			const { dataKey, statusTick } = get();
			set({
				schema: null,
				filePath: null,
				treeData: null,
				nodeIndex: new Map(),
				isUntitled: false,
				linkedFiles: [],
				focusedNodeId: null,
				selectedNodeId: null,
				searchQuery: "",
				searchMatchIds: [],
				searchCurrentIndex: -1,
				schemaErrors: [],
				pendingConfirmation: null,
				pendingDiscard: null,
				saveState: "saved",
				lastSaveError: null,
				failureCount: 0,
				lastSavedDataKey: dataKey,
				lastSavedStatusTick: statusTick,
				externalEditPending: null,
				autosavePaused: false,
				liveEventMeta: {},
			});
			useHistoryStore.getState().clear();
		},

		reloadSchema: (schema) => {
			const treeData = schema.nodes[0] ? toTreeDatum(schema.nodes[0]) : null;
			const nodeIndex = buildNodeIndex(schema.nodes);
			const nextKey = String(Number(get().dataKey) + 1);
			const agentRevision =
				Math.max(schema.revision ?? 0, get().agentRevision) + 1;
			// RC9: the same file came back from disk, so a target that survived
			// the edit is still the user's place in the tree. One that did not
			// must be dropped rather than left pointing at a dead id.
			const survives = (id: string | null): string | null =>
				id && nodeIndex.has(id) ? id : null;
			set({
				schema: { ...schema },
				agentRevision,
				treeData,
				nodeIndex,
				dataKey: nextKey,
				statusTick: 0,
				focusedNodeId: survives(get().focusedNodeId),
				selectedNodeId: survives(get().selectedNodeId),
				searchQuery: "",
				searchMatchIds: [],
				searchCurrentIndex: -1,
				pendingConfirmation: null,
				saveState: "saved",
				lastSaveError: null,
				failureCount: 0,
				externalEditPending: null,
				autosavePaused: false,
				lastSavedDataKey: nextKey,
				lastSavedStatusTick: 0,
			});
			// The disk version replaced memory: the in-memory edits are gone.
			useHistoryStore.getState().clear();
		},

		newUntitledSchema: () => {
			// Plan 03-04c (EDIT-17): in-memory schema with no disk path. The first
			// autosave fire after a mutation pops Utils.saveFileDialog via
			// useAutosave's flushNow → saveFileAs RPC.
			const rootId = crypto.randomUUID();
			const now = new Date().toISOString();
			const statusConfig = NEW_ROADMAP_STATUS_CONFIG.map((e) => ({ ...e }));
			const schema: RoadmapSchema = {
				version: "1.0",
				title: "Untitled Roadmap",
				statusConfig,
				nodes: [
					{
						id: rootId,
						title: "Untitled",
						status: defaultStatusFor({ statusConfig }, "open"),
						createdAt: now,
						updatedAt: now,
					},
				],
			};
			// Reuse loadSchema for tree/index/dataKey bookkeeping, then mark
			// isUntitled and clear filePath in the same set() so subscribers see
			// one consistent transition.
			get().loadSchema(schema, null);
			set({ isUntitled: true });
		},

		adoptSchema: (schema, also) => {
			const tree = {
				schema,
				treeData: schema.nodes[0] ? toTreeDatum(schema.nodes[0]) : null,
				dataKey: String(Number(get().dataKey) + 1),
				nodeIndex: buildNodeIndex(schema.nodes),
				...searchStateForTree(schema.nodes),
			};
			set({ ...tree, ...also?.(tree) });
		},

		// --- Structural mutations ------------------------------------------------

		addChild: (parentId, title, id, options) => {
			const schema = get().schema;
			if (!schema) return null;
			const nodes = schema.nodes;
			const found = findParentAndIndex(nodes, parentId);
			if (!found) return null;
			// v0.7 Phase 4: caller-supplied id (uniqueness is the caller's gate —
			// agentRpcHandler rejects collisions with duplicate_id before this).
			const newNode = makeNewNode(schema, title, id, options);
			const index = childCount(parentId);
			const nextNodes = insertAt(nodes, parentId, index, newNode);
			bumpStructural(
				nextNodes,
				options?.liveEvent
					? { liveEvent: { nodeId: newNode.id, ...options.liveEvent } }
					: undefined,
			);
			record({ kind: "create", parentId, index, subtree: newNode });
			return newNode.id;
		},

		addSiblingAbove: (nodeId) => addSibling(nodeId, 0),

		addSiblingBelow: (nodeId) => addSibling(nodeId, 1),

		deleteNode: (nodeId) => {
			const schema = get().schema;
			if (!schema) return { deletedCount: 0 };
			const nodes = schema.nodes;
			const found = findParentAndIndex(nodes, nodeId);
			if (!found) return { deletedCount: 0 };
			const target = found.parentArray[found.index];
			// No-op when deleting the last remaining root node
			if (!found.parent && nodes.length === 1) {
				return { deletedCount: 0 };
			}
			const deletedCount = countSubtree(target);
			const parentId = found.parent ? found.parent.id : null;
			// Resolve the focus/selection successor BEFORE mutation. Without
			// this, deleting the focused node leaves focusedNodeId null and
			// the user is stranded — no keyboard target to navigate from.
			// Preference: previous sibling > next sibling > parent.
			const prevSibling =
				found.index > 0 ? found.parentArray[found.index - 1] : null;
			const nextSibling =
				found.index < found.parentArray.length - 1
					? found.parentArray[found.index + 1]
					: null;
			const successorId =
				prevSibling?.id ?? nextSibling?.id ?? found.parent?.id ?? null;
			const nextNodes = immutablyReplaceArray(nodes, parentId, (arr) => {
				const copy = [...arr];
				copy.splice(found.index, 1);
				return copy;
			});
			const prev = get();
			const reassignSel = prev.selectedNodeId === nodeId;
			const reassignFocus = prev.focusedNodeId === nodeId;
			bumpStructural(nextNodes);
			record({ kind: "delete", parentId, index: found.index, subtree: target });
			if (reassignSel || reassignFocus) {
				set({
					selectedNodeId: reassignSel ? successorId : prev.selectedNodeId,
					focusedNodeId: reassignFocus ? successorId : prev.focusedNodeId,
				});
			}
			return { deletedCount };
		},

		requestDelete: (nodeId) => {
			const node = get().nodeIndex.get(nodeId);
			if (!node) return;
			const childCount = node.children?.length ?? 0;
			if (childCount === 0) {
				get().deleteNode(nodeId);
				return;
			}
			// pendingConfirmation.deletedCount = descendants only (countSubtree
			// includes the root itself). The dialog renders "Delete node and N
			// child(ren)?" — user's mental model of N is descendants, not
			// "subtree size including the node they clicked".
			set({
				pendingConfirmation: {
					nodeId,
					nodeTitle: node.title,
					deletedCount: countSubtree(node) - 1,
				},
			});
		},

		confirmDelete: () => {
			const pending = get().pendingConfirmation;
			if (!pending) return;
			get().deleteNode(pending.nodeId);
			set({ pendingConfirmation: null });
		},

		cancelDelete: () => {
			set({ pendingConfirmation: null });
		},

		duplicateNode: (nodeId) => {
			const schema = get().schema;
			if (!schema) return null;
			const nodes = schema.nodes;
			const found = findParentAndIndex(nodes, nodeId);
			if (!found) return null;
			const source = found.parentArray[found.index];
			const clone = refreshNodeIds(source);
			const parentId = found.parent ? found.parent.id : null;
			const index = found.index + 1;
			bumpStructural(insertAt(nodes, parentId, index, clone));
			record({ kind: "create", parentId, index, subtree: clone });
			return clone.id;
		},

		moveNodeUp: (nodeId) => {
			const schema = get().schema;
			if (!schema) return;
			const nodes = schema.nodes;
			const found = findParentAndIndex(nodes, nodeId);
			if (!found || found.index === 0) return;
			const parentId = found.parent ? found.parent.id : null;
			const idx = found.index;
			const nextNodes = immutablyReplaceArray(nodes, parentId, (arr) => {
				const copy = [...arr];
				const tmp = copy[idx - 1];
				copy[idx - 1] = copy[idx];
				copy[idx] = tmp;
				return copy;
			});
			// preserveNodeIndex: the node objects (and their IDs) are unchanged —
			// only their position within the children array changed, so the existing
			// nodeIndex Map entries remain valid.
			bumpStructural(nextNodes, { preserveNodeIndex: true });
			recordMove(
				nodeId,
				{ parentId, index: idx },
				{ parentId, index: idx - 1 },
			);
		},

		moveNodeDown: (nodeId) => {
			const schema = get().schema;
			if (!schema) return;
			const nodes = schema.nodes;
			const found = findParentAndIndex(nodes, nodeId);
			if (!found) return;
			const len = found.parentArray.length;
			if (found.index >= len - 1) return;
			const parentId = found.parent ? found.parent.id : null;
			const idx = found.index;
			const nextNodes = immutablyReplaceArray(nodes, parentId, (arr) => {
				const copy = [...arr];
				const tmp = copy[idx + 1];
				copy[idx + 1] = copy[idx];
				copy[idx] = tmp;
				return copy;
			});
			bumpStructural(nextNodes, { preserveNodeIndex: true });
			recordMove(
				nodeId,
				{ parentId, index: idx },
				{ parentId, index: idx + 1 },
			);
		},

		// Phase 6 PLUG-AGENT-UPDATE-05: re-parent a node to a new parent at optional position.
		// Cycle detection and cross-ref-boundary check are performed by callers
		// (agentRpcHandler.ts cycle gate; agentRequestHandler.ts cross-ref gate). v0.8.4
		// Phase 8: the action also refuses a cycle itself (canMoveUnder), and a null
		// newParentId moves to the root level. No-op when nodeId or newParentId not found.
		//
		// CR-01 (06-REVIEW): explicit self-move guard inside the store action as
		// defense-in-depth. Without it, moveNode(X, X) removed X from its parent
		// then failed to re-insert (the second immutablyReplaceArray walks for X
		// in the post-remove tree where X no longer exists, so the insertion
		// callback is never invoked) — silently deleting X. The dispatcher in
		// agentRpcHandler also rejects self-moves, but every caller-trusts-caller
		// chain needs a self-protective base case.
		moveNode: (nodeId, newParentId, position) => {
			const schema = get().schema;
			if (!schema) return;
			const nodes = schema.nodes;
			const found = findParentAndIndex(nodes, nodeId);
			if (!found) return;
			// Also the CR-01 self-move guard: isDescendantOf is reflexive.
			if (!canMoveUnder(get().nodeIndex, nodeId, newParentId)) return;
			const node = found.parentArray[found.index];
			const currentParentId = found.parent ? found.parent.id : null;
			const nodesAfterRemove = immutablyReplaceArray(
				nodes,
				currentParentId,
				(arr) => {
					const copy = [...arr];
					copy.splice(found.index, 1);
					return copy;
				},
			);
			let insertedAt = 0;
			const nextNodes = immutablyReplaceArray(
				nodesAfterRemove,
				newParentId,
				(arr) => {
					const copy = [...arr];
					const pos =
						position !== undefined
							? Math.min(position, copy.length)
							: copy.length;
					insertedAt = pos;
					copy.splice(pos, 0, node);
					return copy;
				},
			);
			bumpStructural(nextNodes);
			recordMove(
				nodeId,
				{ parentId: currentParentId, index: found.index },
				{ parentId: newParentId, index: insertedAt },
			);
		},

		indentNode: (nodeId) => {
			const schema = get().schema;
			if (!schema) return;
			const target = indentTarget(schema.nodes, nodeId);
			if (!target) return;
			get().moveNode(nodeId, target.newParentId, target.position);
		},

		outdentNode: (nodeId) => {
			const schema = get().schema;
			if (!schema) return;
			const target = outdentTarget(schema.nodes, nodeId);
			if (!target) return;
			get().moveNode(nodeId, target.newParentId, target.position);
		},

		renameNode: (nodeId, title) => {
			const trimmed = title.trim();
			if (!trimmed) return;
			const schema = get().schema;
			if (!schema) return;
			const before = get().nodeIndex.get(nodeId)?.title;
			const now = new Date().toISOString();
			const nextNodes = immutablyUpdateNode(schema.nodes, nodeId, (n) => ({
				...n,
				title: trimmed,
				updatedAt: now,
			}));
			bumpStructural(nextNodes);
			if (before !== undefined && before !== trimmed)
				record({ kind: "rename", nodeId, before, after: trimmed });
		},

		undo: () => stepHistory("undo"),
		redo: () => stepHistory("redo"),

		// --- In-place mutations --------------------------------------------------

		// Strict on write: only a status the open roadmap declares (statusListOf).
		updateNodeStatus: (nodeId, status) => {
			const schema = get().schema;
			if (schema && isDeclaredStatus(schema, status))
				editField(nodeId, "status", status);
		},

		updateNodeType: (nodeId, type) => editField(nodeId, "type", type),

		updateNodeMetadata: (nodeId, metadata) =>
			editField(nodeId, "metadata", metadata),

		updateNodeNotes: (nodeId, notes) => editField(nodeId, "notes", notes),

		updateNodesBatch: (updates) => {
			const nodeIndex = get().nodeIndex;
			const now = new Date().toISOString();
			const changed = updates.map((u) => {
				const node = nodeIndex.get(u.nodeId);
				return node ? applyNodePatchInPlace(node, u, now) : [];
			});
			// Mirror the single-item no-op short-circuits: an all-no-op batch
			// leaves revision/statusTick untouched.
			if (changed.some((fields) => fields.length > 0)) {
				set({
					statusTick: get().statusTick + 1,
					...advanceRevisions(),
				});
			}
			return changed;
		},

		setStatusConfig: (list) => {
			const revisions = advanceRevisions();
			if (!revisions) return;
			const { statusConfig: _replaced, ...rest } = revisions.schema;
			const schema = list.length > 0 ? { ...rest, statusConfig: list } : rest;
			set({ statusTick: get().statusTick + 1, ...revisions, schema });
			useHistoryStore.getState().clear();
		},

		updateNodeGit: (nodeId, patch) => {
			const node = get().nodeIndex.get(nodeId);
			if (!node) return { ok: false, field: "nodeId", value: nodeId };
			const link = applyGitPatch(node, patch);
			if (!link.ok) return link;
			const removed = Object.keys(node.metadata ?? {}).filter(
				(key) => !(key in (link.metadata ?? {})),
			);
			const before: LinkState = { git: node.git };
			const after: LinkState = { git: link.git };
			if (removed.length > 0) {
				before.metadata = Object.fromEntries(
					removed.map((key) => [key, node.metadata?.[key]]),
				);
				after.metadata = Object.fromEntries(removed.map((key) => [key, null]));
			}
			const changed = writeLink(nodeId, after);
			if (changed.length > 0) record({ kind: "git", nodeId, before, after });
			return { ok: true, changed };
		},

		setSelectedNode: (id) => {
			set({ selectedNodeId: id });
		},

		setFocusedNode: (id) => {
			set({ focusedNodeId: id });
		},

		setLayout: (orientation) => {
			set({ layoutOrientation: orientation });
		},

		// --- Node search ---------------------------------------------------------

		setSearchQuery: (query) => {
			const { schema, searchInNotes } = get();
			const matches = schema
				? collectSearchMatches(schema.nodes, query, { notes: searchInNotes })
				: [];
			set({
				searchQuery: query,
				searchMatchIds: matches,
				searchCurrentIndex: matches.length > 0 ? 0 : -1,
			});
		},

		setSearchInNotes: (value) => {
			set({ searchInNotes: value });
			// Same recompute as a structural edit: the current match stays current
			// when it is still in the (wider or narrower) result set.
			const schema = get().schema;
			if (schema) set(searchStateForTree(schema.nodes));
		},

		stepSearchMatch: (delta) => {
			const { searchMatchIds, searchCurrentIndex } = get();
			if (searchMatchIds.length === 0) return;
			const n = searchMatchIds.length;
			// Wraparound: stepping past the ends cycles round (browser Ctrl+F).
			const next = (((searchCurrentIndex + delta) % n) + n) % n;
			set({ searchCurrentIndex: next });
		},

		clearSearch: () => {
			set({ searchQuery: "", searchMatchIds: [], searchCurrentIndex: -1 });
		},

		getCurrentSearchMatchId: () => {
			const { searchMatchIds, searchCurrentIndex } = get();
			if (searchCurrentIndex < 0 || searchCurrentIndex >= searchMatchIds.length)
				return null;
			return searchMatchIds[searchCurrentIndex];
		},

		getSelectedNode: () => {
			const { nodeIndex, selectedNodeId } = get();
			return nodeIndex.get(selectedNodeId ?? "");
		},

		getNodeCount: () => {
			return get().nodeIndex.size;
		},

		// --- Clipboard -----------------------------------------------------------

		copySubtreeToClipboard: async (nodeId) => {
			const node = get().nodeIndex.get(nodeId);
			if (!node) return;
			const serialized = serializeSubtree(node);
			// Clone so later in-place edits to the source don't contaminate the buffer.
			set({ lastCopiedSubtree: structuredClone(node) });
			// Best-effort clipboard write
			try {
				await navigator.clipboard.writeText(serialized);
			} catch {
				// CEF may deny writeText in some builds; in-memory buffer covers us.
			}
		},

		pasteFromClipboard: async (parentId) => {
			let subtree: RoadmapNode | null = null;
			// Try clipboard.readText first
			try {
				const text = await navigator.clipboard.readText();
				subtree = parseSubtree(text);
			} catch {
				// readText denied — fall back to in-memory buffer
			}
			if (!subtree) {
				subtree = get().lastCopiedSubtree;
			}
			if (!subtree) return null;
			const schema = get().schema;
			if (!schema) return null;
			const fresh = withKnownStatuses(refreshNodeIds(subtree), schema);
			// Insert into parent (or as root sibling if parentId null)
			const index = childCount(parentId);
			bumpStructural(insertAt(schema.nodes, parentId, index, fresh));
			record({ kind: "create", parentId, index, subtree: fresh });
			return fresh.id;
		},

		// --- Viewport ------------------------------------------------------------

		// The one camera command (v0.8.1 D3): fit the whole tree. The bounding
		// box is the union of the cards actually mounted, so only the Canvas can
		// compute it — the store dispatches a CustomEvent its listener consumes.
		// `resetView` used to sit beside this, setting a translate from
		// window.innerWidth and zoom 0.8 under a "Fit to View" label; TopBar and
		// the canvas context menu both call `fitView` now, so it is gone.
		fitView: () => {
			if (typeof window === "undefined") return;
			window.dispatchEvent(new CustomEvent("roadraven:fit-view"));
		},

		// v0.8.2 F6: the top-bar −/+ buttons. Same shape as fitView — only the
		// Canvas knows the live (possibly mid-gesture) transform and the
		// container centre the step zooms about.
		requestZoom: (direction) => {
			if (typeof window === "undefined") return;
			window.dispatchEvent(
				new CustomEvent("roadraven:zoom", { detail: direction }),
			);
		},

		setTranslate: (translate) => {
			const cur = get().translate;
			if (cur.x === translate.x && cur.y === translate.y) return;
			set({ translate });
		},

		setZoomLevel: (zoom) => {
			if (get().zoomLevel === zoom) return;
			set({ zoomLevel: zoom });
		},

		// Single write for a d3 gesture: the canvas learns translate and zoom
		// in the same event and must not publish a half-updated viewport.
		// The no-op guard is load-bearing — react-d3-tree echoes the props it
		// was just handed back through onUpdate, and an unguarded write would
		// turn that echo into a render loop.
		setViewport: (translate, zoom) => {
			const cur = get();
			if (
				cur.translate.x === translate.x &&
				cur.translate.y === translate.y &&
				cur.zoomLevel === zoom
			) {
				return;
			}
			set({ translate, zoomLevel: zoom });
		},

		setSchemaErrors: (errors) => set({ schemaErrors: errors }),

		// --- Plan 03-04b: Save state machine --------------------------------

		setSaveState: (state, errorMsg) =>
			set((prev) => ({
				saveState: state,
				lastSaveError: errorMsg
					? { message: errorMsg, attemptedAt: Date.now() }
					: prev.lastSaveError,
				failureCount:
					state === "saved"
						? 0
						: state === "error-retrying"
							? prev.failureCount + 1
							: prev.failureCount,
			})),

		setExternalEdit: (path) =>
			set({
				externalEditPending: path ? { path } : null,
				autosavePaused: path !== null,
			}),

		resolveExternalEdit: (action) => {
			const cur = get().externalEditPending;
			if (!cur) return;
			set({ externalEditPending: null, autosavePaused: false });
			// Reload wiring lives in Plan 04c. Emit a CustomEvent the later hook
			// subscribes to. "keep" simply resumes autosave above.
			if (action === "reload" && typeof window !== "undefined") {
				window.dispatchEvent(
					new CustomEvent("roadraven:reload-file", {
						detail: { path: cur.path },
					}),
				);
			}
		},

		triggerSave: () => {
			// Manual retry entry — used by SaveIndicator and SaveFailureModal.
			// The useAutosave hook owns the flushNow logic; this just signals.
			if (typeof window !== "undefined") {
				window.dispatchEvent(new CustomEvent("roadraven:trigger-save"));
			}
		},

		// --- Plan 04-03: Live event actions (PLUG-03, PLUG-04) ------------------

		applyEventBatch: (updates) => {
			if (updates.length === 0) return;
			const state = get();
			const nodeIndex = state.nodeIndex;
			const nextLiveEventMeta = { ...state.liveEventMeta };
			let statusChanged = false;
			// In-place mutation via nodeIndex (mirrors updateNodeStatus pattern — preserves
			// the data reference so react-d3-tree does NOT deep-clone, keeping dataKey stable)
			for (const u of updates) {
				const node = nodeIndex.get(u.nodeId);
				if (node && node.status !== u.status) {
					node.status = u.status as typeof node.status;
					statusChanged = true;
				}
				nextLiveEventMeta[u.nodeId] = {
					lastEventAt: u.lastEventAt,
					source: u.source,
					meta: u.meta,
				};
			}
			const revisions = statusChanged ? advanceRevisions() : null;
			// A no-op status still publishes fresh live metadata for the pulse, but
			// does not dirty the persisted document via statusTick/revision.
			set({
				liveEventMeta: nextLiveEventMeta,
				...(statusChanged ? { statusTick: state.statusTick + 1 } : {}),
				...(revisions ?? {}),
				// dataKey intentionally NOT bumped — phase 4 overlay is status-only (PLUG-03)
			});
		},

		bumpLiveTick: () => set((s) => ({ liveTick: s.liveTick + 1 })),

		isNodeLive: (nodeId) => {
			const meta = get().liveEventMeta[nodeId];
			if (!meta) return false;
			return Date.now() - meta.lastEventAt < LIVE_WINDOW_MS;
		},

		recordLiveSource: (nodeId, source, meta) => {
			const state = get();
			if (!state.nodeIndex.get(nodeId)) return;
			set({
				liveEventMeta: {
					...state.liveEventMeta,
					[nodeId]: {
						lastEventAt: Date.now(),
						source,
						meta,
					},
				},
				statusTick: state.statusTick + 1,
			});
		},
	};
});

/**
 * React hook: returns true iff the given node received a live event within the
 * last 30 seconds. Re-evaluates whenever liveTick bumps (1Hz via App.tsx setInterval)
 * or liveEventMeta changes — see D-14, D-15 in 04-CONTEXT.md.
 */
export function useIsNodeLive(nodeId: string): boolean {
	return useRoadmapStore((s) => {
		// Subscribe to liveTick so the selector re-runs every 1Hz tick.
		void s.liveTick;
		const meta = s.liveEventMeta[nodeId];
		if (!meta) return false;
		return Date.now() - meta.lastEventAt < LIVE_WINDOW_MS;
	});
}
