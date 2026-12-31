// The host's end of a tab's /rpc WebSocket (shared/browserProtocol.ts).
//
// A tab is the real renderer, so it sends the requests the renderer sends
// the desktop main process. What becomes of each is in one table,
// BROWSER_REQUEST_ROUTES (shared/browserProtocol.ts): the ones that would
// change the document are run on the host's document instead
// (./documentHost.ts) and answered from it; the ones the table names go to
// the same main-process handlers the host's own document uses; every other
// one is refused. In the other direction the router keeps every tab's copy
// current: a `browser.snapshot` after each change, the event log, view
// commands.

import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { getLogger } from "@logtape/logtape";
import type { WebSocket } from "ws";
import {
	type BrowserFrame,
	type BrowserHostRequests,
	type BrowserRequestsRouted,
	type BrowserTabMessages,
	type BrowserTabRequests,
	type DirEntry,
	type DocSnapshot,
	hasBrowserRoute,
	IGNORED_RESPONSE,
	type SyncStamp,
} from "../../../../shared/browserProtocol.ts";
import type { RoadmapRPCType } from "../../../../shared/types.ts";
import { requestMain } from "./bridge";
import { withDialogRequester } from "./dialogRequester";
import {
	closeForTab,
	currentEventLog,
	currentSnapshot,
	newForTab,
	onEventLogAppend,
	onSnapshotChange,
	onViewCommand,
	openForTab,
	saveAsForTab,
	saveForTab,
	syncFromTab,
	type TabPickPath,
} from "./documentHost";

const log = getLogger(["roadraven", "host", "tabs"]);

type MainRequests = RoadmapRPCType["bun"]["requests"];
type TabMessages = RoadmapRPCType["webview"]["messages"] & BrowserTabMessages;
type HelloResponse = BrowserHostRequests["browser.hello"]["response"];
type DocSyncParams = BrowserHostRequests["browser.docSync"]["params"];
type DocSyncResponse = BrowserHostRequests["browser.docSync"]["response"];
type ListDirResponse = BrowserHostRequests["browser.listDir"]["response"];
/** A document response, with the host state it leaves the tab at. */
type Stamped = Record<string, unknown> & { _sync: SyncStamp };
/** A refusal: the tab keeps the document it has. */
type Unstamped = MainRequests["loadFile"]["response"] & { _sync?: undefined };

/** How long a tab's path dialog may stay open (the renderer's own RPC limit). */
const PICK_PATH_TIMEOUT_MS = 120_000;
/** A directory listing is a dialog's content, not a file index. */
const MAX_DIR_ENTRIES = 2000;

interface Tab {
	ws: WebSocket;
	/** False until browser.hello: a tab gets no pushes before it has the document. */
	ready: boolean;
	/** The value of `seq` this tab's copy of the document corresponds to. */
	knownSeq: number;
	/** The highest host revision the tab has shown it holds (documentHost.adoptFromSave). */
	provenRevision: number;
	/** Document-replacing requests in flight: snapshots wait for their response. */
	replacing: number;
	/** browser.pickPath requests this tab has not answered yet. */
	picks: Map<string, (path: string | null) => void>;
	/** browser.confirm requests this tab has not answered yet. */
	questions: Map<string, (yes: boolean) => void>;
}

export interface TabRouter {
	/** Takes over an authenticated /rpc WebSocket. */
	accept(ws: WebSocket): void;
	count(): number;
	broadcast<K extends keyof TabMessages>(
		name: K,
		payload: TabMessages[K],
	): void;
	stop(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `path` of a request's params when it is a string, else null. */
function pathParam(params: unknown): string | null {
	return isRecord(params) && typeof params.path === "string"
		? params.path
		: null;
}

/** The path a tab's `browser.pickPath` response chose; null = cancelled. */
function pickedPath(response: Record<string, unknown>): string | null {
	return (response.error ? null : pathParam(response.result)) || null;
}

/** A tab's answer to `browser.confirm`: yes only when it says exactly that. */
function saidYes(response: Record<string, unknown>): boolean {
	const { error, result } = response;
	return !error && isRecord(result) && result.yes === true;
}

async function entryKind(
	dir: string,
	entry: { name: string; isDirectory(): boolean; isSymbolicLink(): boolean },
): Promise<"dir" | "file"> {
	if (!entry.isSymbolicLink()) return entry.isDirectory() ? "dir" : "file";
	try {
		return (await stat(join(dir, entry.name))).isDirectory() ? "dir" : "file";
	} catch {
		// A dangling link: listed as a file, opening it reports the error.
		return "file";
	}
}

/**
 * `browser.listDir`: the directories and `.json` files of one directory, for
 * the tab's open / save dialog. A directory that cannot be read comes back
 * empty with the reason, so the dialog can show it and still navigate away.
 */
export async function listDir(
	path: string | null,
	workspaceDir: string | null,
): Promise<ListDirResponse> {
	const dir = resolve(path ?? workspaceDir ?? homedir());
	const up = dirname(dir);
	const parent = up === dir ? null : up;
	try {
		const entries: DirEntry[] = [];
		for (const entry of await readdir(dir, { withFileTypes: true })) {
			const kind = await entryKind(dir, entry);
			if (kind === "file" && !entry.name.toLowerCase().endsWith(".json")) {
				continue;
			}
			entries.push({ name: entry.name, path: join(dir, entry.name), kind });
		}
		entries.sort(
			(a, b) =>
				(a.kind === b.kind ? 0 : a.kind === "dir" ? -1 : 1) ||
				a.name.localeCompare(b.name),
		);
		return { path: dir, parent, entries: entries.slice(0, MAX_DIR_ENTRIES) };
	} catch (err) {
		return {
			path: dir,
			parent,
			entries: [],
			error: (err as NodeJS.ErrnoException).code ?? String(err),
		};
	}
}

export function createTabRouter(opts: {
	version: string;
	workspaceDir: string | null;
}): TabRouter {
	const tabs = new Set<Tab>();
	// Counts the changes of the host's document that a tab mirrors. A tab is
	// current when its knownSeq equals it.
	let seq = 0;
	let flushScheduled = false;

	const send = (tab: Tab, frame: BrowserFrame): void => {
		tab.ws.send(JSON.stringify(frame));
	};
	const respond = (tab: Tab, id: string, result: unknown): void => {
		send(tab, { type: "response", id, result });
	};

	const stampOf = (snapshot: DocSnapshot): SyncStamp => ({
		docKey: snapshot.docKey,
		revision: snapshot.revision,
	});

	// One snapshot per burst of store updates (an agent tool often makes
	// several), serialized once for all tabs.
	const flush = (): void => {
		flushScheduled = false;
		let frame: string | null = null;
		for (const tab of tabs) {
			if (!tab.ready || tab.replacing > 0 || tab.knownSeq === seq) continue;
			frame ??= JSON.stringify({
				type: "message",
				name: "browser.snapshot",
				payload: currentSnapshot(),
			} satisfies BrowserFrame);
			tab.ws.send(frame);
			tab.knownSeq = seq;
		}
	};
	const scheduleFlush = (): void => {
		if (flushScheduled) return;
		flushScheduled = true;
		queueMicrotask(flush);
	};

	const broadcast = <K extends keyof TabMessages>(
		name: K,
		payload: TabMessages[K],
	): void => {
		const frame = JSON.stringify({
			type: "message",
			name,
			payload,
		} satisfies BrowserFrame);
		for (const tab of tabs) if (tab.ready) tab.ws.send(frame);
	};

	const subscriptions = [
		onSnapshotChange(() => {
			seq++;
			scheduleFlush();
		}),
		onEventLogAppend((events) => broadcast("pushEventLog", { events })),
		onViewCommand((command) => broadcast("browser.view", command)),
	];

	/** The native-dialog stand-in for `tab`: resolves with the picked path. */
	const pickPathIn =
		(tab: Tab): TabPickPath =>
		(params) =>
			new Promise((resolvePick) => {
				const id = randomUUID();
				const settle = (path: string | null): void => {
					clearTimeout(timer);
					tab.picks.delete(id);
					resolvePick(path);
				};
				const timer = setTimeout(() => settle(null), PICK_PATH_TIMEOUT_MS);
				tab.picks.set(id, settle);
				send(tab, {
					type: "request",
					id,
					method: "browser.pickPath",
					params,
				});
			});

	/** The native yes / no window's stand-in for `tab`; silence is a no. */
	const confirmIn =
		(tab: Tab) => (params: BrowserTabRequests["browser.confirm"]["params"]) =>
			new Promise<boolean>((resolveAnswer) => {
				const id = randomUUID();
				const settle = (yes: boolean): void => {
					clearTimeout(timer);
					tab.questions.delete(id);
					resolveAnswer(yes);
				};
				const timer = setTimeout(() => settle(false), PICK_PATH_TIMEOUT_MS);
				tab.questions.set(id, settle);
				send(tab, { type: "request", id, method: "browser.confirm", params });
			});

	const hello = (tab: Tab): HelloResponse => {
		const snapshot = currentSnapshot();
		tab.ready = true;
		tab.knownSeq = seq;
		return {
			snapshot,
			events: currentEventLog(),
			appVersion: opts.version,
			platform: process.platform,
			homeDir: homedir(),
			workspaceDir: opts.workspaceDir,
			pathSeparator: sep === "\\" ? "\\" : "/",
		};
	};

	const docSync = async (
		tab: Tab,
		params: unknown,
	): Promise<DocSyncResponse> => {
		if (
			!isRecord(params) ||
			typeof params.docKey !== "string" ||
			typeof params.baseRevision !== "number" ||
			!isRecord(params.schema)
		) {
			throw new Error("browser.docSync: malformed params");
		}
		const edit = params as unknown as DocSyncParams;
		// Sending an edit built on a revision shows the tab holds that revision.
		tab.provenRevision = Math.max(tab.provenRevision, edit.baseRevision);
		const wasCurrent = tab.knownSeq === seq;
		const outcome = syncFromTab(edit);
		// The same-document path is synchronous: whatever moved `seq` up to
		// here is this tab's own edit, which it need not be sent back.
		if (!(outcome instanceof Promise) && outcome.ok && wasCurrent) {
			tab.knownSeq = seq;
		}
		const result = await outcome;
		if (result.ok) {
			tab.provenRevision = result.revision;
		} else {
			// The tab rebases on the host's document: make sure it gets it, even
			// if it was sent this state once before.
			tab.knownSeq = -1;
			scheduleFlush();
		}
		return result;
	};

	/**
	 * loadFile / newFile / closeFile replace the tab's document with the
	 * response. Snapshots are held back meanwhile: one arriving first would
	 * look to the tab's own load guard like a concurrent edit. `answer` is
	 * called and its result sent in one synchronous step, so the content, the
	 * stamp and knownSeq describe the same state of the host's document.
	 */
	const answerReplacing = async (
		tab: Tab,
		id: string,
		run: () => Promise<(snapshot: DocSnapshot) => Stamped | Unstamped>,
	): Promise<void> => {
		tab.replacing++;
		try {
			const answer = await run();
			const snapshot = currentSnapshot();
			const result = answer(snapshot);
			respond(tab, id, result);
			// A stamped response hands the tab the document as it is now. It
			// cannot carry live-event metadata, though: when there is some, the
			// tab stays "behind" and the snapshot follows the response.
			if (
				"_sync" in result &&
				Object.keys(snapshot.liveEventMeta).length === 0
			) {
				tab.knownSeq = seq;
			}
		} finally {
			tab.replacing--;
			scheduleFlush();
		}
	};

	const loadFile = (tab: Tab, id: string, params: unknown): Promise<void> =>
		answerReplacing(tab, id, async () => {
			const path = isRecord(params) ? params.path : undefined;
			if (typeof path !== "string") throw new Error("loadFile: path missing");
			const outcome = await openForTab(path);
			return (snapshot) => {
				if (!outcome.ok) return { data: null, errors: outcome.errors };
				return {
					data: snapshot.schema,
					filePath: outcome.filePath,
					errors: [],
					// Already applied to `data` on the host.
					sidecarUpdates: [],
					linkedFiles: snapshot.linkedFiles,
					_sync: stampOf(snapshot),
				};
			};
		});

	// The `document` requests, each run on the host's document. They send
	// their own response (see answerReplacing).
	const documentRequests: Record<
		BrowserRequestsRouted<"document">,
		(tab: Tab, id: string, params: unknown) => Promise<void>
	> = {
		loadFile,
		newFile: (tab, id) =>
			answerReplacing(tab, id, async () => {
				await newForTab();
				return (snapshot) => ({
					data: snapshot.schema,
					filePath: null,
					_sync: stampOf(snapshot),
				});
			}),
		closeFile: (tab, id) =>
			answerReplacing(tab, id, async () => {
				await closeForTab();
				return (snapshot) => ({ ok: true, _sync: stampOf(snapshot) });
			}),
		saveFile: async (tab, id, params) => {
			const result = await saveForTab(
				params as MainRequests["saveFile"]["params"],
				tab.provenRevision,
			);
			respond(tab, id, result);
		},
		saveFileAs: async (tab, id, params) => {
			const result = await saveAsForTab(
				params as MainRequests["saveFileAs"]["params"],
				tab.provenRevision,
				pickPathIn(tab),
			);
			respond(tab, id, { ...result, _sync: stampOf(currentSnapshot()) });
		},
	};

	/**
	 * Every request but the `document` ones. One of the desktop contract is
	 * handed to a main-process handler only in the classes that say so; the
	 * rest, and a name that is no request at all, are refused.
	 */
	const dispatch = async (
		tab: Tab,
		method: string,
		params: unknown,
	): Promise<unknown> => {
		if (method === "browser.docSync") return docSync(tab, params);
		if (method === "browser.listDir") {
			return listDir(pathParam(params), opts.workspaceDir);
		}
		if (hasBrowserRoute(method, "main")) return requestMain(method, params);
		if (hasBrowserRoute(method, "dialog")) {
			return withDialogRequester(
				{ kind: "tab", pickPath: pickPathIn(tab), confirm: confirmIn(tab) },
				() => requestMain(method, params),
			);
		}
		if (hasBrowserRoute(method, "ignored")) return IGNORED_RESPONSE;
		throw new Error(`Unknown request "${method}".`);
	};

	const handleRequest = async (
		tab: Tab,
		id: string,
		method: string,
		params: unknown,
	): Promise<void> => {
		try {
			if (method === "browser.hello") {
				// Synchronous, so no push can slip in between the state the
				// response describes and the tab being marked as holding it.
				respond(tab, id, hello(tab));
			} else if (hasBrowserRoute(method, "document")) {
				await documentRequests[method](tab, id, params);
			} else {
				respond(tab, id, await dispatch(tab, method, params));
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			log.warn`tab request ${method} failed: ${message}`;
			send(tab, { type: "response", id, error: { message } });
		}
	};

	const handleFrame = (tab: Tab, text: string): void => {
		let frame: unknown;
		try {
			frame = JSON.parse(text);
		} catch {
			return;
		}
		if (!isRecord(frame) || typeof frame.id !== "string") return;
		if (frame.type === "request" && typeof frame.method === "string") {
			void handleRequest(tab, frame.id, frame.method, frame.params);
		} else if (frame.type === "response") {
			tab.picks.get(frame.id)?.(pickedPath(frame));
			tab.questions.get(frame.id)?.(saidYes(frame));
		}
	};

	return {
		accept(ws) {
			const tab: Tab = {
				ws,
				ready: false,
				knownSeq: -1,
				provenRevision: -1,
				replacing: 0,
				picks: new Map(),
				questions: new Map(),
			};
			tabs.add(tab);
			log.info`tab connected (${tabs.size} open)`;
			ws.on("message", (raw, isBinary) => {
				if (!isBinary) handleFrame(tab, raw.toString());
			});
			ws.on("close", () => {
				tabs.delete(tab);
				// Nobody is left to answer: every open dialog is a cancel.
				for (const settle of [...tab.picks.values()]) settle(null);
				for (const settle of [...tab.questions.values()]) settle(false);
				log.info`tab disconnected (${tabs.size} open)`;
			});
			ws.on("error", (err) => {
				log.warn`tab socket error: ${String(err)}`;
			});
		},
		count: () => tabs.size,
		broadcast,
		stop() {
			for (const unsubscribe of subscriptions) unsubscribe();
			// A deliberate stop: a tab that finds no host again tells the user
			// why, rather than only "reconnecting".
			broadcast("browser.bye", { reason: "host-stopped" });
			for (const tab of tabs) tab.ws.close(1001, "Going Away");
		},
	};
}
