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
	getAncestorPath,
	hasUnsavedEdits,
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

/** What a new tree means for the view: selection and focus move to what is
 *  left of them, and a confirmation about a node that is gone is dropped. */
function viewAfter(
	state: Store,
	current: RoadmapSchema,
	nodeIndex: ReadonlyMap<string, unknown>,
) {
	const pending = state.pendingConfirmation;
	return {
		selectedNodeId: survivorOf(state.selectedNodeId, current, nodeIndex),
		focusedNodeId: survivorOf(state.focusedNodeId, current, nodeIndex),
		pendingConfirmation:
			pending && nodeIndex.has(pending.nodeId) ? pending : null,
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
	if (state.hostUnsaved !== snapshot.unsaved) {
		patch.hostUnsaved = snapshot.unsaved;
	}
	if (!jsonEqual(state.linkedFiles, snapshot.linkedFiles)) {
		patch.linkedFiles = snapshot.linkedFiles;
	}
	if (!jsonEqual(state.liveEventMeta, snapshot.liveEventMeta)) {
		patch.liveEventMeta = snapshot.liveEventMeta;
	}
	return patch;
}

/** The store fields that turn `current` into `target` when the tree keeps
 *  its shape (schemaDiff.ts). In-place changes are made here. */
function fieldPatch(
	state: Store,
	current: RoadmapSchema,
	target: RoadmapSchema,
	kind: "none" | "in-place",
): Partial<Store> {
	if (kind === "none") {
		return current.revision === target.revision
			? {}
			: { schema: withTopLevelOf(target, current, current.nodes) };
	}
	syncNodesInPlace(current.nodes, target.nodes);
	return {
		schema: withTopLevelOf(target, current, current.nodes),
		// Cards re-read their node on statusTick.
		statusTick: state.statusTick + 1,
	};
}

/** The host saves what it sent. A tab with nothing of its own unsaved stays
 *  "saved", and an untitled one is not asked for a file name. */
function savedMarks(
	state: Store,
	dataKey: string,
	statusTick: number,
): Partial<Store> {
	if (hasUnsavedEdits(state)) return {};
	return { lastSavedDataKey: dataKey, lastSavedStatusTick: statusTick };
}

/**
 * Make the store's document equal `target` without disturbing the user:
 * search, selection and camera stay, and nothing enters the undo ring. The
 * smallest kind of change that gets there is made (schemaDiff.ts); a new tree
 * goes through the store's own action for one (adoptSchema).
 */
export function applyKeepingView(
	target: RoadmapSchema,
	snapshot: DocSnapshot,
): void {
	const state = useRoadmapStore.getState();
	const current = state.schema;
	if (!current) return;
	const side = sideFields(state, snapshot);
	const kind = classifyChange(current, target);
	if (kind === "structural") {
		// A rebuilt tree bumps statusTick too, so a load-shaped change (new
		// index, saved keys, tick 0) is not taken for a file being opened
		// (lib/logoFx/triggers.ts classifyLoad).
		const statusTick = state.statusTick + 1;
		const nodes = structuredClone(target.nodes);
		state.adoptSchema(withTopLevelOf(target, current, nodes), (tree) => ({
			...side,
			...viewAfter(state, current, tree.nodeIndex),
			statusTick,
			...savedMarks(state, tree.dataKey, statusTick),
		}));
		return;
	}
	const patch = { ...side, ...fieldPatch(state, current, target, kind) };
	useRoadmapStore.setState({
		...patch,
		...savedMarks(state, state.dataKey, patch.statusTick ?? state.statusTick),
	});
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
		hostUnsaved: snapshot.unsaved,
		agentRevision: snapshot.revision,
		liveEventMeta: snapshot.liveEventMeta,
		schemaErrors: [],
	});
}
