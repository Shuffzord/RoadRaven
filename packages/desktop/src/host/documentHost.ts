// "S": the document of the browser-mode host. The renderer's real stores
// (roadmapStore, eventLogStore, historyStore), its agent dispatcher and its
// file flows run here, inside Node, with nothing rendering them — so every
// agent tool and every safety gate is the desktop app's own code. Browser
// tabs mirror this document; this module is what they and the host's main
// half call to read it and to change it.

import { existsSync, mkdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { getLogger } from "@logtape/logtape";
import type { RoadmapSchema } from "../../../../packages/core/src/schema";
import { RoadmapSchemaSchema } from "../../../../packages/core/src/schema";
import {
	type BrowserHostRequests,
	type BrowserTabMessages,
	type DiscardConsent,
	type DocSnapshot,
	UNSAVED_WORK,
} from "../../../../shared/browserProtocol.ts";
import { docKeyOf, untitledKey } from "../../../../shared/docIdentity.ts";
import type {
	IntegrationEvent,
	RoadmapRPCType,
} from "../../../../shared/types.ts";
import { atomicWrite } from "../bun/atomicWrite";
import { canonicalizeSchemaJson } from "../bun/canonicalJson";
import { loadSettings } from "../bun/settings";
import { startAllowlistSync } from "../mainview/allowlistSync";
import { serializeFileOperation } from "../mainview/fileOperationQueue";
import { startAutosave } from "../mainview/hooks/useAutosave";
import {
	flushUnsavedEdits,
	handleExternalFileChange,
	requestAndApply,
	saveAs,
} from "../mainview/hooks/useFileActions";
import {
	FOCUS_NODE_EVENT,
	type NodeFocusRequest,
} from "../mainview/lib/focusRequest";
import { electroview } from "../mainview/rpc";
import { useEventLogStore } from "../mainview/store/eventLogStore";
import { withoutHistory } from "../mainview/store/historyStore";
import {
	hasUnsavedEdits,
	useRoadmapStore,
} from "../mainview/store/roadmapStore";
import { type DialogRequester, withDialogRequester } from "./dialogRequester";
import type { ReplaceGuard } from "./replaceGuard";
import { canonicalPath } from "./security";

const log = getLogger(["roadraven", "host", "document"]);

type MainRequests = RoadmapRPCType["bun"]["requests"];
type DocSyncParams = BrowserHostRequests["browser.docSync"]["params"];
type DocSyncResponse = BrowserHostRequests["browser.docSync"]["response"];
type ViewCommand = BrowserTabMessages["browser.view"];
export type TabPickPath = Extract<DialogRequester, { kind: "tab" }>["pickPath"];
type SchemaError = { path: string; message: string; code: string };
type StoreState = ReturnType<typeof useRoadmapStore.getState>;

// -- window ------------------------------------------------------------------

/**
 * The renderer modules reach their collaborators through `window` events
 * (roadraven:trigger-save, roadraven:fit-view, roadraven:focus-node) and take
 * `typeof window` as "the app is running". Node has no window, so the host
 * provides the least that satisfies them: an EventTarget with a viewport
 * size. No `document`: nothing here renders, and libraries take `document`
 * (not `window`) as the sign of a browser. Returns the removal.
 */
export function installWindowGlobal(): () => void {
	const scope = globalThis as { window?: unknown };
	if (scope.window !== undefined) return () => undefined;
	const windowGlobal = Object.assign(new EventTarget(), {
		innerWidth: 1280,
		innerHeight: 800,
	});
	scope.window = windowGlobal;
	return () => {
		if (scope.window === windowGlobal) delete scope.window;
	};
}

// -- reading the document ------------------------------------------------------

export function currentSnapshot(): DocSnapshot {
	const state = useRoadmapStore.getState();
	return {
		docKey: docKeyOf(state),
		revision: state.agentRevision,
		schema: state.schema,
		filePath: state.filePath,
		isUntitled: state.isUntitled,
		unsaved: isUnsavedUntitled(state),
		linkedFiles: state.linkedFiles,
		liveEventMeta: state.liveEventMeta,
	};
}

/** Calls `listener` after every store update that changes the DocSnapshot. */
export function onSnapshotChange(listener: () => void): () => void {
	return useRoadmapStore.subscribe((next, prev) => {
		if (
			next.schema !== prev.schema ||
			next.agentRevision !== prev.agentRevision ||
			next.filePath !== prev.filePath ||
			next.isUntitled !== prev.isUntitled ||
			next.linkedFiles !== prev.linkedFiles ||
			next.liveEventMeta !== prev.liveEventMeta ||
			isUnsavedUntitled(next) !== isUnsavedUntitled(prev)
		) {
			listener();
		}
	});
}

/** The event log as a tab starts with it. */
export function currentEventLog(): IntegrationEvent[] {
	return useEventLogStore.getState().rows;
}

/**
 * Calls `listener` with the entries each append added to the event log:
 * agent audit entries and live events alike, since both land in this store.
 */
export function onEventLogAppend(
	listener: (events: IntegrationEvent[]) => void,
): () => void {
	return useEventLogStore.subscribe((next, prev) => {
		if (next.rows === prev.rows) return;
		// The store keeps a sliding window, so lengths do not tell what is new;
		// the last entry it had before does. Gone from the window = all new.
		const last = prev.rows[prev.rows.length - 1];
		const added = next.rows.slice(last ? next.rows.lastIndexOf(last) + 1 : 0);
		if (added.length > 0) listener(added);
	});
}

/**
 * Calls `listener` for the view commands an agent tool raises on the host's
 * window (cameraFitView, revealNode). Only a tab has a canvas to move.
 */
export function onViewCommand(
	listener: (command: ViewCommand) => void,
): () => void {
	const onFit = (): void => listener({ event: "roadraven:fit-view" });
	const onFocus = (e: Event): void => {
		const { detail } = e as CustomEvent<NodeFocusRequest>;
		listener({ event: "roadraven:focus-node", detail });
	};
	window.addEventListener("roadraven:fit-view", onFit);
	window.addEventListener(FOCUS_NODE_EVENT, onFocus);
	return () => {
		window.removeEventListener("roadraven:fit-view", onFit);
		window.removeEventListener(FOCUS_NODE_EVENT, onFocus);
	};
}

// -- taking a tab's edits ------------------------------------------------------

/**
 * Two schemas hold the same roadmap when they would be written as the same
 * file. `revision` is left out: it counts mutations on each side and differs
 * between a tab and the host for the same content.
 *
 * Stricter than the tab's `sameContent` (packages/core/src/equality.ts, equal
 * as JSON values) in one place: the key order inside values the file keeps as
 * written (`plugin`, unknown keys; src/bun/canonicalJson.ts). A tab does not
 * count such a difference as an edit, so it never sends one by itself; sent
 * along with a real edit, it is taken with it, because the file would change.
 */
function sameFile(a: RoadmapSchema, b: RoadmapSchema): boolean {
	const { revision: _a, ...restA } = a;
	const { revision: _b, ...restB } = b;
	return canonicalizeSchemaJson(restA) === canonicalizeSchemaJson(restB);
}

/**
 * Replace the host's schema with a tab's. A structural change as far as the
 * store is concerned (dataKey moves), which is what marks the document dirty
 * for autosave and refreshes the event server's node allowlist. Not an edit
 * of the host's own, so it stays out of the undo ring.
 */
function adoptSchema(schema: RoadmapSchema): number {
	const state = useRoadmapStore.getState();
	const agentRevision = state.agentRevision + 1;
	withoutHistory(() => {
		state.adoptSchema(
			{ ...schema, revision: (state.schema?.revision ?? 0) + 1 },
			() => ({ agentRevision }),
		);
	});
	return agentRevision;
}

function assertValidSchema(schema: unknown, request: string): void {
	const parsed = RoadmapSchemaSchema.safeParse(schema);
	if (parsed.success) return;
	const issue = parsed.error.issues[0];
	throw new Error(
		`${request}: invalid schema: ${issue.path.map(String).join(".")}: ${issue.message}`,
	);
}

/**
 * Have the open roadmap's file hold all of it, before a tab's request
 * replaces or closes the roadmap and before the host stops: pending edits
 * are written, and so is a file another program has removed. An untitled
 * roadmap has no file to write to — the person in the tab chose to leave
 * it, as with the desktop app's Discard. False when the write failed; a
 * tab's request then leaves the document open.
 */
export async function flushOpenDocument(): Promise<boolean> {
	const state = useRoadmapStore.getState();
	if (!state.schema || !state.filePath || state.isUntitled) return true;
	if (fileIsCurrent(state.filePath)) return true;
	return flushUnsavedEdits();
}

/**
 * A tab's "edit" of the untitled roadmap that keeps none of its nodes is
 * another roadmap in its place. With unsaved work in it that takes the tab's
 * word (newFile with `_discard`), which an edit cannot carry.
 */
function isAnotherRoadmap(state: StoreState, schema: RoadmapSchema): boolean {
	if (!isUnsavedUntitled(state)) return false;
	const keepsOne = (nodes: RoadmapSchema["nodes"]): boolean =>
		nodes.some(
			(node) => state.nodeIndex.has(node.id) || keepsOne(node.children ?? []),
		);
	return !keepsOne(schema.nodes);
}

/** The tab opened a document of its own (a bundled sample): the host follows. */
async function replaceWithUntitled(
	schema: RoadmapSchema,
): Promise<DocSyncResponse> {
	try {
		// A tab's own document comes with no word about the one it replaces.
		return await whenRoadmapMayGo(undefined, (mayGo) =>
			serializeFileOperation(async () => {
				if (!mayGo()) return AGAIN;
				// Main half first: it drops the previous file's path, watchers'
				// target and save cache, so nothing can write the new document
				// over that file.
				await electroview?.rpc?.request.newFile({});
				withoutHistory(() => {
					useRoadmapStore.getState().loadSchema(schema, null);
					useRoadmapStore.setState({ isUntitled: true });
				});
				return {
					ok: true as const,
					revision: useRoadmapStore.getState().agentRevision,
				};
			}),
		);
	} catch (err) {
		if (err instanceof StaysOpenError)
			return { ok: false, reason: "doc_changed" };
		throw err;
	}
}

/**
 * `browser.docSync`: a tab's whole schema, built on host revision
 * `baseRevision`. Taken only when that is still the host's revision —
 * otherwise an agent or another tab wrote in between and the tab rebases on
 * the snapshot it is about to receive. The same-document path is synchronous,
 * so the caller can tell which store change this request caused.
 */
export function syncFromTab(
	params: DocSyncParams,
): DocSyncResponse | Promise<DocSyncResponse> {
	assertValidSchema(params.schema, "browser.docSync");
	const state = useRoadmapStore.getState();
	if (state.schema && params.docKey === docKeyOf(state)) {
		// Checked before the revision: a save that already carried this content
		// (saveForTab) moved the revision without the tab being behind.
		if (sameFile(params.schema, state.schema)) {
			return { ok: true, revision: state.agentRevision };
		}
		if (params.baseRevision !== state.agentRevision) {
			return { ok: false, reason: "stale" };
		}
		if (isAnotherRoadmap(state, params.schema)) {
			return { ok: false, reason: "doc_changed" };
		}
		return { ok: true, revision: adoptSchema(params.schema) };
	}
	if (
		params.baseRevision === state.agentRevision &&
		params.docKey === untitledKey(params.schema)
	) {
		return replaceWithUntitled(params.schema);
	}
	return { ok: false, reason: "doc_changed" };
}

/**
 * saveFile / saveFileAs from a tab carry its whole schema. It normally equals
 * the host's (docSync ran first); when a save follows an edit faster than the
 * sync debounce it is newer, and is taken — but only from a tab that has
 * shown it holds the host's current revision (`provenRevision`), so a tab
 * that is behind cannot write over an agent's change.
 */
function adoptFromSave(
	schema: RoadmapSchema,
	docKeys: string[],
	provenRevision: number,
): void {
	const state = useRoadmapStore.getState();
	if (!state.schema || provenRevision !== state.agentRevision) return;
	if (!docKeys.includes(docKeyOf(state))) return;
	if (!RoadmapSchemaSchema.safeParse(schema).success) return;
	if (sameFile(schema, state.schema)) return;
	adoptSchema(schema);
}

// -- a tab's document requests ----------------------------------------------------
//
// A tab never changes the document alone: these run the change on the host.
// They return outcomes, not responses — the tab router reads the resulting
// document and answers in one synchronous step, so the content and the
// revision it reports always belong together.

/** loadFile from a tab: the host opens the file. */
export async function openForTab(
	path: string,
	discard?: DiscardConsent,
): Promise<
	{ ok: true; filePath: string } | { ok: false; errors: SchemaError[] }
> {
	// Canonical, like an agent's path (./index.ts withCanonicalPath): the
	// file's directory becomes the permitted one, and the two must compare.
	const file = canonicalPath(path, process.cwd());
	try {
		const outcome = await whenRoadmapMayGo(discard, async (mayGo) => {
			const turn = { again: false };
			// allowDirtySnapshot: an untitled roadmap the tab discards is dirty
			// here; mayGo is what decides, in the queue, whether it goes.
			const loaded = await requestAndApply(file, true, () => {
				turn.again = !mayGo();
				return turn.again;
			});
			return turn.again ? AGAIN : loaded;
		});
		if (outcome.ok) return outcome;
		if (outcome.reason === "read_error") {
			return { ok: false, errors: outcome.errors };
		}
		throw new StaysOpenError(
			"The roadmap changed while the file was loading. Try again.",
			"conflict",
		);
	} catch (err) {
		if (!(err instanceof StaysOpenError)) throw err;
		return {
			ok: false,
			errors: [{ path: "", message: err.message, code: err.code }],
		};
	}
}

/** saveFile from a tab: the host writes its own document and reports the result. */
export async function saveForTab(
	params: MainRequests["saveFile"]["params"],
	provenRevision: number,
): Promise<MainRequests["saveFile"]["response"]> {
	const before = useRoadmapStore.getState();
	if (!before.schema || !before.filePath || before.isUntitled) {
		return { ok: false, error: "saveFile: no file path — use saveFileAs" };
	}
	if (params.filePath !== undefined && params.filePath !== before.filePath) {
		return {
			ok: false,
			error: "This tab shows a different roadmap than the one that is open.",
		};
	}
	adoptFromSave(params.schema, [before.filePath], provenRevision);
	const state = useRoadmapStore.getState();
	if (state.saveState === "saved" && fileIsCurrent(before.filePath)) {
		return { ok: true };
	}
	if (await flushUnsavedEdits()) return { ok: true };
	return {
		ok: false,
		error:
			useRoadmapStore.getState().lastSaveError?.message ??
			"The roadmap could not be saved.",
	};
}

/** saveFileAs from a tab: the host's own Save As, with the dialog in that tab. */
export function saveAsForTab(
	params: MainRequests["saveFileAs"]["params"],
	provenRevision: number,
	pickPath: TabPickPath,
): Promise<MainRequests["saveFileAs"]["response"]> {
	// The request does not say which document the tab means; these are the
	// two it can be: its untitled one, or the file its dialog defaults name.
	const docKeys = [untitledKey(params.schema)];
	if (params.defaultPath && params.defaultName) {
		docKeys.push(resolve(params.defaultPath, params.defaultName));
	}
	adoptFromSave(params.schema, docKeys, provenRevision);
	// The dialog opens when the save's turn in the queue has come. Another
	// tab's Open or New may have had its turn first: the roadmap that is
	// open then is not the one this tab asked to save, and is not written
	// under the name it would pick. Asked there, a cancel is the answer.
	const pickForThisRoadmap: TabPickPath = (dialog) =>
		docKeys.includes(docKeyOf(useRoadmapStore.getState()))
			? pickPath(dialog)
			: Promise.resolve(null);
	return withDialogRequester(
		{ kind: "tab", pickPath: pickForThisRoadmap },
		() => saveAs(),
	);
}

/** newFile from a tab: a fresh untitled document on the host. */
export function newForTab(discard?: DiscardConsent): Promise<void> {
	return whenRoadmapMayGo(discard, (mayGo) =>
		serializeFileOperation(async () => {
			if (!mayGo()) return AGAIN;
			const rpc = electroview?.rpc;
			if (!rpc) throw new Error("The document host is not loaded.");
			const created = await rpc.request.newFile({});
			withoutHistory(() => {
				useRoadmapStore.getState().loadSchema(created.data, null);
				useRoadmapStore.setState({ isUntitled: true });
			});
		}),
	);
}

/** closeFile from a tab: back to no document. */
export function closeForTab(discard?: DiscardConsent): Promise<void> {
	return whenRoadmapMayGo(discard, (mayGo) =>
		serializeFileOperation(async () => {
			if (!mayGo()) return AGAIN;
			await electroview?.rpc?.request.closeFile({});
			useRoadmapStore.getState().closeSchema();
		}),
	);
}

// -- what the app shell does around the stores --------------------------------------

/**
 * The file watcher saw the open roadmap change on disk. The renderer's own
 * handler reloads a clean document; with unsaved edits it pauses autosave
 * and waits for a person to choose between "reload" and "keep mine". The
 * host has nobody to ask, so it keeps its edits — the document agents and
 * tabs are working on — and writes them: leaving autosave paused would
 * silently stop every later save.
 */
export async function onExternalFileChange(payload: {
	path: string;
	mainPath?: string;
}): Promise<void> {
	await handleExternalFileChange(payload);
	const state = useRoadmapStore.getState();
	if (!state.externalEditPending) return;
	log.warn`${state.externalEditPending.path} changed on disk while the open roadmap had unsaved edits; keeping the open roadmap's version`;
	state.resolveExternalEdit("keep");
	state.triggerSave();
}

/**
 * True when an agent's openFile cannot go ahead: the open roadmap is untitled
 * and has edits. The dispatcher would try to flush it through a Save As
 * dialog that nobody can answer here, and report a timeout 5 s later.
 */
export function hasUnsavedUntitledEdits(): boolean {
	return isUnsavedUntitled(useRoadmapStore.getState());
}

/** The roadmap in `state` is untitled and has work in it that is in no file. */
function isUnsavedUntitled(state: StoreState): boolean {
	return (
		state.schema !== null &&
		(state.isUntitled || !state.filePath) &&
		hasUnsavedEdits(state)
	);
}

/** A tab's request to replace the open roadmap was turned down: the roadmap
 *  stays as it is. `code` says why, where the tab is told (loadFile). */
class StaysOpenError extends Error {
	constructor(
		message: string,
		readonly code: string,
	) {
		super(message);
	}
}

/** It stays because of work in it that is in no file and that the user in
 *  the tab has not given up. The tab acts on this one (UNSAVED_WORK). */
export class UnsavedWorkError extends StaysOpenError {
	constructor(message: string) {
		super(message, UNSAVED_WORK);
	}
}

/**
 * A tab asks to replace the open roadmap (New, Close, Open). An untitled one
 * with unsaved work goes only when the tab says so for the revision the host
 * is at: the person was asked about exactly this state. Throws the refusal.
 */
function refuseUnsavedWork(discard?: DiscardConsent): void {
	const state = useRoadmapStore.getState();
	if (!isUnsavedUntitled(state)) return;
	if (discard?.revision === state.agentRevision) return;
	throw new UnsavedWorkError(
		discard
			? "The roadmap changed after you chose to discard it, so it stays open. Look again."
			: "The open roadmap is untitled and has changes that are in no file, so it stays open. Save it or discard it first.",
	);
}

/** `replace` found the roadmap changed when its turn came; see below. */
const AGAIN = Symbol("again");
/** How often a request goes back in line behind a save of what was written
 *  while it waited. Once is enough unless the queue is held again each time. */
const REPLACE_ATTEMPTS = 3;

/**
 * Runs a tab's request that replaces or closes the open roadmap, once that
 * roadmap may go. `replace` takes its turn in the file-operation queue and
 * calls `mayGo` there, at the last moment before it replaces anything.
 *
 * The answer on arrival is not enough: another tab's Save As dialog can hold
 * the queue for minutes, and an agent or a tab may write meanwhile. So in the
 * queue the question is put again, to the roadmap as it is by then:
 *   - untitled with unsaved work: the tab's discard has to be for the
 *     revision it is at now, or the request is refused (UnsavedWorkError) and
 *     the person is asked again;
 *   - a file with edits made since it was written at the start: `mayGo` is
 *     false, `replace` answers AGAIN having changed nothing, and the request
 *     starts over, which writes those edits first.
 * A refusal is thrown as a StaysOpenError.
 */
async function whenRoadmapMayGo<T>(
	discard: DiscardConsent | undefined,
	replace: (mayGo: () => boolean) => Promise<T | typeof AGAIN>,
): Promise<T> {
	const mayGo = (): boolean => {
		refuseUnsavedWork(discard);
		const state = useRoadmapStore.getState();
		return isUntitledDocument() || !hasUnsavedEdits(state);
	};
	for (let attempt = 1; ; attempt++) {
		refuseUnsavedWork(discard);
		if (!(await flushOpenDocument())) {
			throw new StaysOpenError(
				"The open roadmap could not be saved, so it stays open.",
				"autosave_timeout",
			);
		}
		const result = await replace(mayGo);
		if (result !== AGAIN) return result;
		if (attempt === REPLACE_ATTEMPTS) {
			throw new StaysOpenError(
				"The open roadmap kept changing while this waited for its turn, so it stays open. Try again.",
				"conflict",
			);
		}
	}
}

/**
 * An agent's createRoadmap replaces the open roadmap, and the dispatcher does
 * that without a look at what is in it (agentRpcHandler.ts, as in the desktop
 * app). In browser mode two things would go with it:
 *   - a file's edits that autosave has not written yet (a tab's, up to two
 *     seconds old). They are written here, before the request goes on; null
 *     when they cannot be, and the roadmap then stays.
 *   - what is written to the roadmap while the request waits for its turn in
 *     the file-operation queue (a tab's Save As dialog can hold it for
 *     minutes). The guard this returns answers that at the moment the
 *     dispatcher's operation is about to replace the roadmap
 *     (./replaceGuard.ts): the agent decided about a roadmap that is another
 *     by then, so it is told, and decides again.
 * An untitled roadmap has no file to write to: createRoadmap is how an agent
 * leaves one.
 */
export async function guardAgentReplace(): Promise<ReplaceGuard | null> {
	if (!(await flushOpenDocument())) return null;
	const revision = useRoadmapStore.getState().agentRevision;
	return {
		unchanged: () => useRoadmapStore.getState().agentRevision === revision,
		refused: false,
	};
}

/**
 * True while the roadmap that is open now is still the open one. An agent's
 * saveFileAs asks when its turn to write has come: a tab's Open or New may
 * have had its turn first, and that roadmap is not the one it meant.
 */
export function openRoadmapWatch(): () => boolean {
	const key = docKeyOf(useRoadmapStore.getState());
	return () => docKeyOf(useRoadmapStore.getState()) === key;
}

/**
 * The file at `filePath` is the open roadmap's and holds everything in it: a
 * save would write the same content again. Autosave asks for such saves (two
 * seconds after every load, and every thirty), and each one would write over
 * what another program has put in the file since the host last read it. A
 * file that is gone is written again.
 */
export function fileIsCurrent(filePath: string | undefined): boolean {
	const state = useRoadmapStore.getState();
	return (
		filePath !== undefined &&
		filePath === state.filePath &&
		!hasUnsavedEdits(state) &&
		existsSync(filePath)
	);
}

/** True when the open roadmap has no file to save to. */
export function isUntitledDocument(): boolean {
	const state = useRoadmapStore.getState();
	return state.schema !== null && (state.isUntitled || !state.filePath);
}

/**
 * The host is stopping and the open roadmap is not all in a file: it is
 * untitled with edits and nobody can be asked where to save it, or the last
 * write to its file failed (flushOpenDocument ran first), which also covers a
 * file that is gone and could not be written again. Either way it would be
 * lost. Writes the roadmap next to the project's other files (`dir`) under a
 * name that says what it is, and returns that path; null when there is
 * nothing to rescue.
 */
export async function writeRecoveryFile(dir: string): Promise<string | null> {
	const state = useRoadmapStore.getState();
	if (!state.schema) return null;
	const fileGone =
		state.filePath !== null && !state.isUntitled && !existsSync(state.filePath);
	if (!hasUnsavedEdits(state) && !fileGone) return null;
	const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
	const path = join(dir, `roadmap-recovered-${stamp}.json`);
	mkdirSync(dir, { recursive: true });
	await atomicWrite(path, canonicalizeSchemaJson(state.schema));
	return path;
}

/** `path` as the file system sees it, or null when that is not in the folder. */
function inWorkspace(
	path: string | undefined,
	workspaceDir: string | null,
): string | null {
	if (!path || !workspaceDir) return null;
	const resolved = canonicalPath(path, process.cwd());
	return resolved.startsWith(resolve(workspaceDir) + sep) ? resolved : null;
}

function lastFileInWorkspace(workspaceDir: string | null): string | null {
	if (!workspaceDir) return null;
	const settings = loadSettings();
	if (settings.reopenLastFile === false) return null;
	return inWorkspace(settings.recentFiles?.[0], workspaceDir);
}

/**
 * What to open at start: ROADRAVEN_FILE if set, else the most recent roadmap —
 * but only one inside the workspace directory, so a host started for one
 * project never shows (or lets an agent edit) a roadmap of another.
 */
async function openBootFile(
	workspaceDir: string | null,
	fallback: string | undefined,
): Promise<void> {
	const explicit = process.env.ROADRAVEN_FILE;
	const named =
		explicit ||
		lastFileInWorkspace(workspaceDir) ||
		inWorkspace(fallback, workspaceDir);
	if (!named) return;
	const path = canonicalPath(named, process.cwd());
	try {
		const outcome = await requestAndApply(path);
		if (outcome.ok) {
			log.info`opened ${outcome.filePath} at start`;
		} else {
			log.warn`could not open ${path} at start: ${outcome.reason}`;
		}
	} catch (err) {
		log.warn`could not open ${path} at start: ${String(err)}`;
	}
}

/**
 * Start what App.tsx starts around the stores: autosave, and the node /
 * status allowlist that follows the schema to the event server. Then open
 * the boot file. Returns the stop function.
 */
export async function startDocumentHost(
	workspaceDir: string | null,
	bootFile?: string,
): Promise<() => void> {
	const stopAutosave = startAutosave();
	const stopAllowlist = startAllowlistSync();

	await openBootFile(workspaceDir, bootFile);

	return () => {
		stopAutosave();
		stopAllowlist();
	};
}
