// Putting a host state into the tab's stores (browser mode). Two ways:
//
//   applyKeepingView  the same document, newer: applied the way an agent edit
//                     lands on the desktop — without touching search,
//                     selection or camera, and without a new tree when only
//                     node fields changed.
//   replaceDocument   another document (or none): loaded as a file is.
//
// Both write the store directly; the caller (docSync.ts) wraps them so the
// write stays out of the undo ring and is not taken for an edit of the user's
// (storeWatch.ts).

import { jsonEqual } from "../../../../../packages/core/src/equality";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import {
	buildNodeIndex,
	collectSearchMatches,
	getAncestorPath,
	hasUnsavedEdits,
	toTreeDatum,
	useRoadmapStore,
} from "../store/roadmapStore";
import { classifyChange, syncNodesInPlace, withTopLevelOf } from "./schemaDiff";

type Store = ReturnType<typeof useRoadmapStore.getState>;

/** After a rebuilt tree: the node itself if it is still there, else the
 *  nearest ancestor that is, so focus and the side panel are not stranded. */
function survivorOf(
	id: string | null,
	before: RoadmapSchema,
	after: ReadonlyMap<string, unknown>,
): string | null {
	if (id === null || after.has(id)) return id;
	const ancestors = getAncestorPath(before.nodes, id);
	return ancestors.reverse().find((a) => after.has(a)) ?? null;
}

/** Same recompute as the store's own structural edits (searchStateForTree):
 *  the current match stays current when it survives. */
function searchAfter(state: Store, schema: RoadmapSchema): Partial<Store> {
	if (state.searchQuery.trim() === "") return {};
	const matches = collectSearchMatches(schema.nodes, state.searchQuery, {
		notes: state.searchInNotes,
	});
	const kept = matches.indexOf(
		state.searchMatchIds[state.searchCurrentIndex] ?? "",
	);
	const clamped = Math.min(
		Math.max(state.searchCurrentIndex, 0),
		matches.length - 1,
	);
	return {
		searchMatchIds: matches,
		searchCurrentIndex: kept >= 0 ? kept : clamped,
	};
}

/** The store fields a new tree replaces (mirrors bumpStructural). */
function rebuilt(state: Store, current: RoadmapSchema, target: RoadmapSchema) {
	const nodes = structuredClone(target.nodes);
	const schema = withTopLevelOf(target, current, nodes);
	const nodeIndex = buildNodeIndex(nodes);
	const pending = state.pendingConfirmation;
	return {
		schema,
		nodeIndex,
		treeData: nodes[0] ? toTreeDatum(nodes[0]) : null,
		dataKey: String(Number(state.dataKey) + 1),
		selectedNodeId: survivorOf(state.selectedNodeId, current, nodeIndex),
		focusedNodeId: survivorOf(state.focusedNodeId, current, nodeIndex),
		pendingConfirmation:
			pending && nodeIndex.has(pending.nodeId) ? pending : null,
		...searchAfter(state, schema),
	} satisfies Partial<Store>;
}

/** The document fields a snapshot carries beside the schema, where they differ. */
function sideFields(state: Store, snapshot: DocSnapshot): Partial<Store> {
	const patch: Partial<Store> = {};
	if (state.agentRevision !== snapshot.revision) {
		patch.agentRevision = snapshot.revision;
	}
	if (state.filePath !== snapshot.filePath) patch.filePath = snapshot.filePath;
	if (state.isUntitled !== snapshot.isUntitled) {
		patch.isUntitled = snapshot.isUntitled;
	}
	if (!jsonEqual(state.linkedFiles, snapshot.linkedFiles)) {
		patch.linkedFiles = snapshot.linkedFiles;
	}
	if (!jsonEqual(state.liveEventMeta, snapshot.liveEventMeta)) {
		patch.liveEventMeta = snapshot.liveEventMeta;
	}
	return patch;
}

/** The store fields that turn `current` into `target`: the smallest kind of
 *  change that gets there (schemaDiff.ts). In-place changes are made here. */
function contentPatch(
	state: Store,
	current: RoadmapSchema,
	target: RoadmapSchema,
): Partial<Store> {
	const kind = classifyChange(current, target);
	if (kind === "none") {
		return current.revision === target.revision
			? {}
			: { schema: withTopLevelOf(target, current, current.nodes) };
	}
	// Cards re-read their node on statusTick. A rebuilt tree bumps it too, so
	// a load-shaped change (new index, saved keys, tick 0) is not taken for a
	// file being opened (lib/logoFx/triggers.ts classifyLoad).
	const statusTick = state.statusTick + 1;
	if (kind === "structural") {
		return { ...rebuilt(state, current, target), statusTick };
	}
	syncNodesInPlace(current.nodes, target.nodes);
	return {
		schema: withTopLevelOf(target, current, current.nodes),
		statusTick,
	};
}

/**
 * Make the store's document equal `target` without disturbing the user:
 * search, selection and camera stay, and nothing enters the undo ring.
 */
export function applyKeepingView(
	target: RoadmapSchema,
	snapshot: DocSnapshot,
): void {
	const state = useRoadmapStore.getState();
	if (!state.schema) return;
	const patch: Partial<Store> = {
		...sideFields(state, snapshot),
		...contentPatch(state, state.schema, target),
	};
	// The host saves what it sent. A tab with nothing of its own unsaved
	// stays "saved", and an untitled one is not asked for a file name.
	if (!hasUnsavedEdits(state)) {
		patch.lastSavedDataKey = patch.dataKey ?? state.dataKey;
		patch.lastSavedStatusTick = patch.statusTick ?? state.statusTick;
	}
	useRoadmapStore.setState(patch);
}

/** Another document took the place of the one the tab showed. */
export function replaceDocument(snapshot: DocSnapshot): void {
	const store = useRoadmapStore.getState();
	if (snapshot.schema) {
		store.loadSchema(
			structuredClone(snapshot.schema),
			snapshot.filePath,
			snapshot.linkedFiles,
		);
	} else if (store.schema) {
		store.closeSchema();
	}
	useRoadmapStore.setState({
		isUntitled: snapshot.isUntitled,
		agentRevision: snapshot.revision,
		liveEventMeta: snapshot.liveEventMeta,
		schemaErrors: [],
	});
}
