// Keeps the tab's document equal to the host's (browser mode). The host holds
// the document; this tab mirrors it and sends the user's edits back.
//
//   host → tab   `browser.snapshot`: applied to the stores the way an agent
//                edit lands on the desktop — outside the undo ring, without
//                touching search, selection or camera, and without a new tree
//                when only node fields changed.
//   tab → host   `browser.docSync`: the whole schema, built on the host
//                revision this module last saw (`base`). The host refuses it
//                when it has moved on; the snapshot it sent meanwhile is then
//                merged with the unsent edits (merge3.ts) and the result sent
//                again on the new base.
//
// Edits made while the host is away stay in the tab. When it is back with the
// same document they are merged in; when it is back with another one, or with
// none, the tab keeps its copy and asks the user which to keep.
//
// `base` is this module's own record of the host's content and revision. The
// store's agentRevision counter is not used for it: every local edit bumps
// that one. It is only set to the host's value so the two read the same.

import { getLogger } from "@logtape/logtape";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type {
	BrowserHostRequests,
	DocSnapshot,
	SyncStamp,
} from "../../../../../shared/browserProtocol";
import { basename } from "../lib/filePath";
import { withoutHistory } from "../store/historyStore";
import {
	buildNodeIndex,
	collectSearchMatches,
	getAncestorPath,
	hasUnsavedEdits,
	toTreeDatum,
	useRoadmapStore,
} from "../store/roadmapStore";
import { jsonEqual, merge3 } from "./merge3";
import { type ReplaceChoice, useReplaceStore } from "./replaceStore";
import {
	classifyChange,
	sameContent,
	syncNodesInPlace,
	withTopLevelOf,
} from "./schemaDiff";

const log = getLogger(["webview", "browser", "sync"]);

type Store = ReturnType<typeof useRoadmapStore.getState>;
type SyncResult = BrowserHostRequests["browser.docSync"]["response"];
type Hello = BrowserHostRequests["browser.hello"]["response"];
type Forward = (params?: unknown) => Promise<unknown>;

/** The transport as this module needs it (hostLink.ts; a fake in tests). */
export interface DocSyncLink {
	isOpen(): boolean;
	request(
		method: string,
		params: unknown,
		options?: { queue?: boolean },
	): Promise<unknown>;
}

export interface DocSyncOptions {
	/** Trailing debounce of local edits before they are sent. */
	debounceMs?: number;
	/** How long a save waits for the tab's edits to reach the host. */
	flushWaitMs?: number;
	/** How long to wait for the snapshot a refusal announced before asking. */
	resyncAfterMs?: number;
}

/** The host's document as this tab last knew it. */
interface Base {
	docKey: string;
	revision: number;
	schema: RoadmapSchema | null;
}

const NO_DOCUMENT = "none";
const UNTITLED = "untitled:";

/** The file a docKey names; null for an unsaved document or none. */
function fileOf(docKey: string): string | null {
	return docKey === NO_DOCUMENT || docKey.startsWith(UNTITLED) ? null : docKey;
}

/** The host names an unsaved document after its first root, so an accepted
 *  edit that changes the first root changes the key. */
function keyAfterEdit(docKey: string, schema: RoadmapSchema): string {
	return docKey.startsWith(UNTITLED)
		? `${UNTITLED}${schema.nodes[0]?.id ?? ""}`
		: docKey;
}

function holds(state: Store, base: Base): boolean {
	return (
		state.schema !== null &&
		base.schema !== null &&
		state.filePath === fileOf(base.docKey)
	);
}

/** The host state a snapshot stands for, on a copy the store cannot touch. */
function baseOf(snapshot: DocSnapshot): Base {
	return {
		docKey: snapshot.docKey,
		revision: snapshot.revision,
		schema: snapshot.schema ? structuredClone(snapshot.schema) : null,
	};
}

function sharesNode(a: RoadmapSchema | null, b: RoadmapSchema | null): boolean {
	if (!a || !b) return false;
	const ids = buildNodeIndex(b.nodes);
	return [...buildNodeIndex(a.nodes).keys()].some((id) => ids.has(id));
}

/**
 * Whether `snapshot` is a newer state of the document `base` is, as opposed
 * to another document. The same key says so. So does an unsaved document that
 * still has some of the same nodes under a new key: its key changed because
 * its first root did, or because it was saved to a file.
 */
function continues(base: Base, snapshot: DocSnapshot): boolean {
	if (snapshot.docKey === base.docKey) return true;
	if (!base.docKey.startsWith(UNTITLED)) return false;
	return sharesNode(base.schema, snapshot.schema);
}

/** A document the tab made by itself (a bundled sample) and the host has not
 *  taken yet: it has no file and is not the document `base` describes. */
function isOwnDocument(state: Store, base: Base): boolean {
	return (
		state.schema !== null && state.filePath === null && !holds(state, base)
	);
}

/** Whether applying `snapshot` would throw away edits the host never got:
 *  the tab's copy differs from what the host last had, and the snapshot is
 *  not a newer state of that document. */
function replacesUnsentEdits(
	state: Store,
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
function contentAfter(
	state: Store,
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
function applyKeepingView(target: RoadmapSchema, snapshot: DocSnapshot): void {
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
function replaceDocument(snapshot: DocSnapshot): void {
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

export interface DocSync {
	/** The snapshot of a (re)connect: the host's state, whatever its revision
	 *  (a restarted host counts from the start again). */
	applyHello(snapshot: DocSnapshot): void;
	/** A `browser.snapshot` message. */
	applySnapshot(snapshot: DocSnapshot): void;
	/** Send unsent edits now and wait until the host has them. False when
	 *  that could not be reached (not connected, or out of time). */
	flush(): Promise<boolean>;
	/** DocumentGate for the calls that replace or save the document. */
	gate(method: string, params: unknown, forward: Forward): Promise<unknown>;
	/** Run after every applied host state (deferred view commands). */
	onApplied(listener: () => void): void;
	/** Watch the store and the page; returns the undo. */
	start(): () => void;
	/** The host state this tab is built on (tests, diagnostics). */
	base(): SyncStamp;
}

type Plan = "idle" | "push" | "wait" | "adopt" | "resync";

export function createDocSync(
	link: DocSyncLink,
	options: DocSyncOptions = {},
): DocSync {
	const debounceMs = options.debounceMs ?? 40;
	const flushWaitMs = options.flushWaitMs ?? 30_000;
	const resyncAfterMs = options.resyncAfterMs ?? 1000;

	let base: Base = { docKey: NO_DOCUMENT, revision: 0, schema: null };
	// What the subscriber last saw, to tell a document change from any other
	// store update (camera, selection, liveTick).
	let seenSchema = useRoadmapStore.getState().schema;
	let seenPath = useRoadmapStore.getState().filePath;
	// True while this module writes the store: those writes are the host's
	// state arriving, not edits to send back.
	let applying = false;
	// Document calls of this tab in flight (gate). Snapshots wait for them:
	// the caller compares the store before and after its call and treats a
	// change in between as a conflict (useFileActions.ts isConflicted).
	let gated = 0;
	let deferred: { snapshot: DocSnapshot; hello: boolean } | null = null;
	// The host's newest state while the user is asked whether it may replace
	// the tab's unsent edits. Nothing is applied or sent until they answer.
	let asking: DocSnapshot | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let resyncTimer: ReturnType<typeof setTimeout> | null = null;
	let pushing: Promise<void> | null = null;
	// The host refused an edit as stale and its snapshot has not arrived yet.
	let awaitingRebase = false;
	// Edits sent to the host / covered by a save the host confirmed. Equal
	// means the tab has nothing of its own for the host to save.
	let sentEdits = 0;
	let savedEdits = 0;
	let saveAsked = false;
	const waiting = new Set<() => void>();
	const appliedListeners = new Set<() => void>();

	const store = (): Store => useRoadmapStore.getState();

	function writeStore(write: () => void): void {
		applying = true;
		try {
			withoutHistory(write);
		} finally {
			applying = false;
			seenSchema = store().schema;
			seenPath = store().filePath;
		}
	}

	function progressed(): void {
		for (const wake of [...waiting]) wake();
	}

	function setBase(next: Base): void {
		base = next;
		awaitingRebase = false;
		if (resyncTimer) clearTimeout(resyncTimer);
		resyncTimer = null;
	}

	function plan(): Plan {
		const state = store();
		if (asking) return "wait";
		if (!state.schema) return base.schema ? "resync" : "idle";
		// The tab's own document: the host is asked to take it.
		if (isOwnDocument(state, base)) return "adopt";
		// Anything else the host does not have is a misunderstanding: take the
		// host's state again.
		if (!holds(state, base)) return "resync";
		if (sameContent(state.schema, base.schema)) return "idle";
		return awaitingRebase ? "wait" : "push";
	}

	function schedule(delay = debounceMs): void {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			push();
		}, delay);
	}

	function armResync(): void {
		if (resyncTimer) return;
		resyncTimer = setTimeout(() => {
			resyncTimer = null;
			void resync();
		}, resyncAfterMs);
	}

	async function resync(): Promise<void> {
		if (gated > 0 || !link.isOpen()) return;
		try {
			const hello = (await link.request(
				"browser.hello",
				{},
				{ queue: false },
			)) as Hello;
			receive(hello.snapshot, true);
		} catch {
			// The connection went; its return brings a hello of its own.
		}
	}

	/** Have the host start an unsaved document for the one the tab made. */
	async function adopt(): Promise<void> {
		const result = (await link.request("newFile", {}, { queue: false })) as {
			data?: RoadmapSchema;
			_sync?: SyncStamp;
		};
		if (!result?.data || !result._sync) {
			armResync();
			return;
		}
		setBase({
			docKey: result._sync.docKey,
			revision: result._sync.revision,
			schema: structuredClone(result.data),
		});
	}

	async function sendEdits(schema: RoadmapSchema): Promise<void> {
		const sent = structuredClone(schema);
		const { docKey, revision } = base;
		sentEdits++;
		const result = (await link.request(
			"browser.docSync",
			{ docKey, baseRevision: revision, schema: sent },
			{ queue: false },
		)) as SyncResult;
		if (base.docKey !== docKey) return;
		if (result.ok) {
			// A snapshot of the same revision may have come first; it is the
			// host's own copy and stays.
			if (result.revision > base.revision) {
				setBase({
					docKey: keyAfterEdit(docKey, sent),
					revision: result.revision,
					schema: sent,
				});
			}
			if (store().agentRevision !== base.revision) {
				writeStore(() =>
					useRoadmapStore.setState({ agentRevision: base.revision }),
				);
			}
		} else if (base.revision === revision) {
			log.debug`Host refused an edit (${result.reason}); waiting for its snapshot`;
			awaitingRebase = true;
			armResync();
		}
	}

	function push(): void {
		if (pushing || gated > 0 || !link.isOpen()) return;
		const next = plan();
		const schema = store().schema;
		if (next === "resync") armResync();
		if (!schema || (next !== "adopt" && next !== "push")) return;
		const run = next === "adopt" ? adopt() : sendEdits(schema);
		pushing = run
			.catch(() => {
				// The connection went mid-call. Its return brings a hello, which
				// merges what is unsent and sends it again, or asks (receive).
			})
			.finally(() => {
				pushing = null;
				progressed();
				// A snapshot may have waited to learn whether this edit got in.
				drain();
			});
	}

	/** Put a host state into the stores: over the tab's document when it is
	 *  the same one, in its place when it is another. */
	function apply(
		state: Store,
		previous: Base,
		snapshot: DocSnapshot,
		replace = false,
	): void {
		const target = replace ? null : contentAfter(state, previous, snapshot);
		writeStore(() => {
			if (target) applyKeepingView(target, snapshot);
			else replaceDocument(snapshot);
		});
		// A replaced document leaves nothing of this tab's to save.
		if (!target) savedEdits = sentEdits;
		progressed();
		for (const listener of [...appliedListeners]) listener();
		// Merged edits still have to reach the host, on the new base.
		schedule(0);
	}

	function pauseAutosave(paused: boolean): void {
		if (store().autosavePaused === paused) return;
		writeStore(() => useRoadmapStore.setState({ autosavePaused: paused }));
	}

	function stopAsking(): void {
		asking = null;
		useReplaceStore.setState({ pending: null });
		pauseAutosave(false);
	}

	/** "Use the host's": the edits go, the host's newest state comes in. */
	function takeHosts(snapshot: DocSnapshot): void {
		const state = store();
		const previous = base;
		stopAsking();
		setBase(baseOf(snapshot));
		apply(state, previous, snapshot, true);
	}

	/** "Keep mine" for a file: the host opens that file again, and the edits
	 *  are merged into what it reads from disk and sent. */
	async function reopenMine(path: string): Promise<void> {
		const answer = (await link
			.request("loadFile", { path }, { queue: false })
			.catch(() => null)) as {
			data?: RoadmapSchema | null;
			linkedFiles?: string[];
			_sync?: SyncStamp;
		} | null;
		const local = store().schema;
		const before = base.schema;
		if (!answer?.data || !answer._sync || !local || !before) {
			useReplaceStore.setState((s) => ({
				pending: s.pending && {
					...s.pending,
					busy: false,
					error: `RoadRaven could not open ${basename(path)} again.`,
				},
			}));
			return;
		}
		const { docKey, revision } = answer._sync;
		const merged = merge3(before, local, answer.data);
		stopAsking();
		setBase({ docKey, revision, schema: structuredClone(answer.data) });
		writeStore(() =>
			applyKeepingView(merged, {
				docKey,
				revision,
				schema: merged,
				filePath: path,
				isUntitled: false,
				linkedFiles: answer.linkedFiles ?? [],
				liveEventMeta: {},
			}),
		);
		schedule(0);
	}

	/** "Keep mine": the tab's copy becomes the host's document. */
	function keepMine(snapshot: DocSnapshot): void {
		const path = store().filePath;
		if (path !== null) {
			useReplaceStore.setState((s) => ({
				pending: s.pending && { ...s.pending, busy: true, error: null },
			}));
			void reopenMine(path);
			return;
		}
		// An unsaved roadmap: from the host's state on, it is a document the
		// tab made by itself, and the ordinary path has the host take it.
		stopAsking();
		setBase(baseOf(snapshot));
		schedule(0);
	}

	function answer(choice: ReplaceChoice): void {
		if (!asking) return;
		if (choice === "host") takeHosts(asking);
		else keepMine(asking);
	}

	/** Hold `snapshot` back and ask the user (replaceStore, ReplaceDialog). */
	function ask(snapshot: DocSnapshot): void {
		asking = snapshot;
		if (timer) clearTimeout(timer);
		if (resyncTimer) clearTimeout(resyncTimer);
		timer = null;
		resyncTimer = null;
		pauseAutosave(true);
		const open = useReplaceStore.getState().pending;
		useReplaceStore.setState({
			pending: {
				busy: open?.busy ?? false,
				error: open?.error ?? null,
				hostFile: snapshot.filePath,
				hostHasDocument: snapshot.schema !== null,
				mineFile: store().filePath,
				resolve: answer,
			},
		});
	}

	/** Whether `snapshot` is not for now: it waits for a document call of
	 *  this tab that is in flight, or it is old news. */
	function setAside(snapshot: DocSnapshot, hello: boolean): boolean {
		if (gated > 0) {
			// Only the newest matters; each snapshot is the whole state.
			deferred = { snapshot, hello: hello || deferred?.hello === true };
			return true;
		}
		// Revisions grow across documents for as long as the host runs, so an
		// older one is old news whatever it is about. A hello is the state of
		// a host that may have started counting again.
		const known = asking ? asking.revision : base.revision;
		return !hello && snapshot.revision < known;
	}

	function receive(snapshot: DocSnapshot, hello: boolean): void {
		if (setAside(snapshot, hello)) return;
		const state = store();
		if (replacesUnsentEdits(state, base, snapshot)) {
			// An edit on its way to the host may still get in; its answer
			// decides whether there is anything to ask about.
			if (pushing) deferred = { snapshot, hello };
			else ask(snapshot);
			return;
		}
		// The host is back on the tab's document: nothing left to ask.
		if (asking) stopAsking();
		const previous = base;
		setBase(baseOf(snapshot));
		if (isOwnDocument(state, previous)) {
			// The host is about to be asked to take the tab's document (adopt),
			// which replaces whatever this snapshot shows.
			schedule(0);
			return;
		}
		apply(state, previous, snapshot);
	}

	function drain(): void {
		if (gated > 0) return;
		const waited = deferred;
		deferred = null;
		if (waited) receive(waited.snapshot, waited.hello);
		schedule(0);
	}

	/** The host's content after a stamped answer; undefined = cannot tell. */
	function contentOf(
		method: string,
		sent: unknown,
		result: { data?: RoadmapSchema | null },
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

	/** The stamp on a document call's answer: the host state the store is
	 *  about to equal once the caller has applied the answer. */
	function noteStamp(method: string, sent: unknown, answer: unknown): void {
		const result = (answer ?? {}) as {
			data?: RoadmapSchema | null;
			_sync?: SyncStamp;
		};
		const stamp = result._sync;
		// Without a stamp the next look at the store finds a document the base
		// does not describe and takes the host's state again (plan: resync).
		if (!stamp || stamp.revision < base.revision) return;
		const schema = contentOf(method, sent, result, stamp);
		if (schema === undefined) return;
		setBase({ docKey: stamp.docKey, revision: stamp.revision, schema });
	}

	async function flush(): Promise<boolean> {
		if (timer) clearTimeout(timer);
		timer = null;
		const deadline = Date.now() + flushWaitMs;
		for (;;) {
			const next = plan();
			if (next === "idle" && !pushing) return true;
			if (gated > 0 || asking || !link.isOpen()) return false;
			const left = deadline - Date.now();
			if (left <= 0) return false;
			push();
			await new Promise<void>((resolve) => {
				const done = (): void => {
					clearTimeout(limit);
					waiting.delete(done);
					resolve();
				};
				const limit = setTimeout(done, Math.min(left, 250));
				waiting.add(done);
			});
		}
	}

	/** The tab's copy at this moment, and the host state it stands on. */
	function current(params: unknown): unknown {
		const schema = store().schema;
		const stamp: SyncStamp = { docKey: base.docKey, revision: base.revision };
		return {
			...(params as Record<string, unknown>),
			...(schema ? { schema } : {}),
			_sync: stamp,
		};
	}

	/** Nothing of this tab's is unsaved and nothing is on its way to the host:
	 *  the change that woke autosave came from the host, which saves its own. */
	function nothingToSave(): boolean {
		return (
			!pushing && sentEdits === savedEdits && !saveAsked && plan() === "idle"
		);
	}

	async function saveThroughHost(
		params: unknown,
		forward: Forward,
	): Promise<unknown> {
		// The edits travel as browser.docSync, which the host checks against
		// its revision. The save itself then only asks the host to write.
		if (!(await flush())) {
			throw new Error(
				"RoadRaven has not received this tab's edits yet. They stay in this tab; saving works again once it has them.",
			);
		}
		if (sentEdits === savedEdits && !saveAsked) return { ok: true };
		saveAsked = false;
		const covered = sentEdits;
		const result = (await forward(current(params))) as { ok?: boolean };
		if (result?.ok) savedEdits = covered;
		return result;
	}

	function gateSave(params: unknown, forward: Forward): Promise<unknown> {
		if (!nothingToSave()) return saveThroughHost(params, forward);
		// Autosave marks the document "saving" right before this call
		// (useAutosave.ts flushNowSerialized). Taking the mark back in the same
		// turn, before React renders it, keeps the indicator from flashing
		// "Saving…" each time an agent edits or the 30 s sweep comes round.
		if (store().saveState === "saving") {
			writeStore(() => useRoadmapStore.setState({ saveState: "saved" }));
		}
		return Promise.resolve({ ok: true });
	}

	async function gateChange(
		method: string,
		params: unknown,
		forward: Forward,
	): Promise<unknown> {
		// Best effort: the caller's own guard (ensureSafeToDiscard) has saved
		// or discarded the edits before it replaces the document.
		await flush();
		gated++;
		const covered = sentEdits;
		const sent = method === "saveFileAs" ? current(params) : params;
		try {
			const result = await forward(sent);
			noteStamp(method, sent, result);
			const saved = (result as { filePath?: string | null } | null)?.filePath;
			if (method !== "saveFileAs" || saved) savedEdits = covered;
			return result;
		} finally {
			gated--;
			// A task later: the caller applies the answer in the same turn it
			// gets it, and what waited must find the store after that.
			if (gated === 0) setTimeout(drain, 0);
		}
	}

	function start(): () => void {
		const unsubscribe = useRoadmapStore.subscribe((state) => {
			if (applying) return;
			if (state.schema === seenSchema && state.filePath === seenPath) return;
			seenSchema = state.schema;
			seenPath = state.filePath;
			schedule();
		});
		// Ctrl+S, the save indicator's retry: the user asks for a write even
		// when this tab has nothing unsent.
		const onSaveAsked = (): void => {
			saveAsked = true;
		};
		// A tab that is closed or put away must not sit on an edit.
		const sendNow = (): void => {
			if (timer) clearTimeout(timer);
			timer = null;
			push();
		};
		const onVisibility = (): void => {
			if (document.visibilityState === "hidden") sendNow();
		};
		window.addEventListener("roadraven:trigger-save", onSaveAsked);
		window.addEventListener("pagehide", sendNow);
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			unsubscribe();
			if (timer) clearTimeout(timer);
			if (resyncTimer) clearTimeout(resyncTimer);
			window.removeEventListener("roadraven:trigger-save", onSaveAsked);
			window.removeEventListener("pagehide", sendNow);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}

	return {
		applyHello: (snapshot) => receive(snapshot, true),
		applySnapshot: (snapshot) => receive(snapshot, false),
		flush,
		gate: (method, params, forward) =>
			method === "saveFile"
				? gateSave(params, forward)
				: gateChange(method, params, forward),
		onApplied: (listener) => {
			appliedListeners.add(listener);
		},
		start,
		base: () => ({ docKey: base.docKey, revision: base.revision }),
	};
}
