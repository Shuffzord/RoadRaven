// What the tab knows of the host's document (`Base`), and the questions
// docSync.ts asks about it (browser mode): is the tab's document the one the
// host has, does a snapshot continue it or replace it, what is there to do.
//
// Pure: every function answers from its arguments. The tab's side is passed
// in as the two store fields that matter (`TabDocument`), so each rule can be
// read and tested without a store, a socket or a timer.

import { sameContent } from "../../../../../packages/core/src/equality";
import { merge3 } from "../../../../../packages/core/src/merge3";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type {
	DocSnapshot,
	SyncStamp,
} from "../../../../../shared/browserProtocol";
import {
	fileOfKey,
	isUntitledKey,
	NO_DOCUMENT,
	untitledKey,
} from "../../../../../shared/docIdentity";
import { buildNodeIndex } from "../store/roadmapStore";

/** The host's document as this tab last knew it. */
export interface Base {
	docKey: string;
	revision: number;
	schema: RoadmapSchema | null;
	/** The host started this roadmap for a document the tab made (adopt):
	 *  what the tab holds is that document, though they share no node yet. */
	fresh?: boolean;
}

/** The tab's document: the store fields the rules below read. */
export interface TabDocument {
	schema: RoadmapSchema | null;
	filePath: string | null;
}

/** Before the first hello: the host has nothing as far as the tab knows. */
export const NO_BASE: Base = { docKey: NO_DOCUMENT, revision: 0, schema: null };

/** The host names an unsaved document after its first root, so an accepted
 *  edit that changes the first root changes the key. */
export function keyAfterEdit(docKey: string, schema: RoadmapSchema): string {
	return isUntitledKey(docKey) ? untitledKey(schema) : docKey;
}

function sharesNode(a: RoadmapSchema | null, b: RoadmapSchema | null): boolean {
	if (!a || !b) return false;
	const ids = buildNodeIndex(b.nodes);
	return [...buildNodeIndex(a.nodes).keys()].some((id) => ids.has(id));
}

function holds(state: TabDocument, base: Base): boolean {
	if (state.schema === null || base.schema === null) return false;
	if (state.filePath !== fileOfKey(base.docKey)) return false;
	// A file is one document whatever is in it. Two unsaved roadmaps are one
	// only while they share a node: a sample the tab opened over the host's
	// untitled roadmap is another document, not an edit of it.
	if (state.filePath !== null || base.fresh) return true;
	return sharesNode(state.schema, base.schema);
}

/** The host state a snapshot stands for, on a copy the store cannot touch. */
export function baseOf(snapshot: DocSnapshot): Base {
	return {
		docKey: snapshot.docKey,
		revision: snapshot.revision,
		schema: snapshot.schema ? structuredClone(snapshot.schema) : null,
	};
}

/**
 * Whether `snapshot` is a newer state of the document `base` is, as opposed
 * to another document. The same key says so. So does an unsaved document that
 * still has some of the same nodes under a new key: its key changed because
 * its first root did, or because it was saved to a file.
 */
function continues(base: Base, snapshot: DocSnapshot): boolean {
	if (snapshot.docKey === base.docKey) return true;
	if (!isUntitledKey(base.docKey)) return false;
	return sharesNode(base.schema, snapshot.schema);
}

/** A document the tab made by itself (a bundled sample) and the host has not
 *  taken yet: it has no file and is not the document `base` describes. */
export function isOwnDocument(state: TabDocument, base: Base): boolean {
	return (
		state.schema !== null && state.filePath === null && !holds(state, base)
	);
}

/** Whether applying `snapshot` would throw away edits the host never got:
 *  the tab's copy differs from what the host last had, and the snapshot is
 *  not a newer state of that document. */
export function replacesUnsentEdits(
	state: TabDocument,
	base: Base,
	snapshot: DocSnapshot,
): boolean {
	if (!holds(state, base) || sameContent(state.schema, base.schema)) {
		return false;
	}
	return !snapshot.schema || !continues(base, snapshot);
}

/**
 * What the tab's document becomes when `snapshot` continues the document it
 * holds: the snapshot itself, or the snapshot merged with the edits the host
 * has not seen. Null when it is another document, which replaces the tab's.
 */
export function contentAfter(
	state: TabDocument,
	previous: Base,
	snapshot: DocSnapshot,
): RoadmapSchema | null {
	const local = state.schema;
	if (!local || !snapshot.schema || !previous.schema) return null;
	if (!holds(state, previous) || !continues(previous, snapshot)) return null;
	return sameContent(local, previous.schema)
		? snapshot.schema
		: merge3(previous.schema, local, snapshot.schema);
}

/**
 * What there is to do for the tab's document:
 *   idle    it equals the host's
 *   push    it has edits the host has not seen
 *   wait    nothing can be sent until something else happens (see `Waits`)
 *   adopt   the tab made it by itself; the host is asked to take it
 *   resync  it is not what `base` describes; the host's state is taken again
 */
export type Plan = "idle" | "push" | "wait" | "adopt" | "resync";

/** What keeps edits from being sent. */
export interface Waits {
	/** The user is being asked whether the host's document may replace theirs. */
	asking: boolean;
	/** The host refused an edit as stale and its snapshot has not arrived yet. */
	awaitingRebase: boolean;
}

export function planFor(state: TabDocument, base: Base, waits: Waits): Plan {
	if (waits.asking) return "wait";
	if (!state.schema) return base.schema ? "resync" : "idle";
	// The tab's own document: the host is asked to take it.
	if (isOwnDocument(state, base)) return "adopt";
	// Anything else the host does not have is a misunderstanding: take the
	// host's state again.
	if (!holds(state, base)) return "resync";
	if (sameContent(state.schema, base.schema)) return "idle";
	return waits.awaitingRebase ? "wait" : "push";
}

/** The answer of a document call, as far as the stamp on it matters. */
interface StampedAnswer {
	data?: RoadmapSchema | null;
	_sync?: SyncStamp;
}

/** The host's content after a stamped answer; undefined = cannot tell. */
function contentOf(
	base: Base,
	method: string,
	sent: unknown,
	result: StampedAnswer,
	stamp: SyncStamp,
): RoadmapSchema | null | undefined {
	if (stamp.docKey === NO_DOCUMENT) return null;
	if (result.data) return structuredClone(result.data);
	// Save As writes what the tab sent.
	if (method === "saveFileAs") {
		return structuredClone((sent as { schema: RoadmapSchema }).schema);
	}
	return stamp.docKey === base.docKey ? base.schema : undefined;
}

/**
 * The base after a document call (loadFile, newFile, closeFile, saveFileAs)
 * was answered: the stamp on the answer names the host state the store is
 * about to equal once the caller has applied the answer. Null when the answer
 * does not say: the base stays, the next look at the store finds a document
 * it does not describe and takes the host's state again (planFor: resync).
 */
export function baseAfterAnswer(
	base: Base,
	method: string,
	sent: unknown,
	answer: unknown,
): Base | null {
	const result = (answer ?? {}) as StampedAnswer;
	const stamp = result._sync;
	if (!stamp || stamp.revision < base.revision) return null;
	const schema = contentOf(base, method, sent, result, stamp);
	if (schema === undefined) return null;
	return { docKey: stamp.docKey, revision: stamp.revision, schema };
}
