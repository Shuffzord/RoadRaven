// Wire contract between a browser tab and the RoadRaven host that the MCP
// server starts when no desktop app is running (browser mode). The host holds
// the document; a tab mirrors it. Both sides import this file, the same way
// they share the RPC contract in ./types.ts.
//
// Transport: one WebSocket per tab at BROWSER_RPC_PATH, authenticated by the
// host's token (BROWSER_TOKEN_PARAM in the query string). Every frame is one
// JSON object of the BrowserFrame union below.

import type { RoadmapSchema } from "../packages/core/src/schema.ts";
import type { IntegrationEvent, RoadmapRPCType } from "./types.ts";

export const BROWSER_RPC_PATH = "/rpc";
export const BROWSER_TOKEN_PARAM = "t";

/** Where the desktop app is downloaded; the tab's "Get the app" link. */
export const DESKTOP_APP_URL =
	"https://github.com/Shuffzord/RoadRaven/releases/latest";

export type BrowserFrame =
	| { type: "request"; id: string; method: string; params: unknown }
	| {
			type: "response";
			id: string;
			result?: unknown;
			/** `code` names a refusal the tab acts on (UNSAVED_WORK). */
			error?: { message: string; code?: string };
	  }
	| { type: "message"; name: string; payload: unknown };

/** The host's document as a tab mirrors it. */
export interface DocSnapshot {
	/** Identity of the open document: its file path, `untitled:<first root id>`
	 *  for an unsaved one, `none` when nothing is open. A tab never merges its
	 *  own edits into a snapshot of another document. */
	docKey: string;
	/** The host store's agentRevision: strictly increasing while the host runs. */
	revision: number;
	schema: RoadmapSchema | null;
	filePath: string | null;
	isUntitled: boolean;
	/** The roadmap is untitled and has work in it that is in no file (an
	 *  agent's, another tab's): nothing writes it until someone saves it, so a
	 *  tab asks before it replaces it. Always false for a file: the host's
	 *  autosave writes that, and the host flushes it before any replacement. */
	unsaved: boolean;
	linkedFiles: string[];
	liveEventMeta: Record<
		string,
		{ lastEventAt: number; source?: string; meta?: Record<string, unknown> }
	>;
}

/**
 * A tab's word, on loadFile / newFile / closeFile, that the untitled roadmap
 * may go with its unsaved work: `_discard: { revision }`, the host revision
 * the user was asked about. The host replaces an `unsaved` roadmap only for
 * its current revision; without it, or for an older one, it refuses with
 * UNSAVED_WORK and the roadmap stays.
 */
export interface DiscardConsent {
	revision: number;
}

/** Error code of that refusal (loadFile answers it in `errors`). */
export const UNSAVED_WORK = "unsaved_work";

/** Added by the host to the response of a document request a tab made
 *  (loadFile, newFile, closeFile, saveFileAs), so the tab knows which host
 *  state its store is about to equal. */
export interface SyncStamp {
	docKey: string;
	revision: number;
}

export interface DirEntry {
	name: string;
	path: string;
	kind: "dir" | "file";
}

type MainRequests = RoadmapRPCType["bun"]["requests"];

/**
 * What browser mode does with a request of the desktop contract (./types.ts)
 * when a tab makes it:
 *
 *   tab          answered in the tab, whose window, dialog or title the
 *                request is about. Never sent; the host refuses one.
 *   ignored      nothing to do in browser mode: answered with
 *                IGNORED_RESPONSE, by the tab without sending, and by the
 *                host should it be asked.
 *   document     sent; the host runs it on its own document, the one that
 *                every tab mirrors.
 *   dialog       sent; the host's main-process handler answers, and the
 *                dialog that handler opens is shown by the requesting tab.
 *   main         sent; the host's main-process handler answers.
 *   unavailable  not offered in browser mode; the host refuses it.
 */
export type BrowserRequestRoute =
	| "tab"
	| "ignored"
	| "document"
	| "dialog"
	| "main"
	| "unavailable";

/**
 * Every request of the desktop contract, classified. A request added to the
 * contract does not compile until it is listed here, and the host hands a
 * tab's request to a main-process handler only when this table says so:
 * nothing new reaches one, past the host's document, by default.
 *
 * This is about tabs. The host's own document is the renderer of the desktop
 * app in another process: its requests go to the main-process handlers.
 */
export const BROWSER_REQUEST_ROUTES = {
	openFilePicker: "tab",
	saveCopy: "tab",
	setWindowTitle: "tab",
	openExternal: "tab",

	// The host builds the agents' allowlist from its own copy of the document.
	setNodeAllowlist: "ignored",

	loadFile: "document",
	newFile: "document",
	closeFile: "document",
	saveFile: "document",
	saveFileAs: "document",

	importTheme: "dialog",

	// Node checks (docs/node-proof.md): the host runs and judges them.
	getCheckStates: "main",
	runChecks: "main",
	acceptUnproven: "main",
	currentCommit: "main",
	askApproval: "main",
	allowChecks: "main",

	packText: "main",
	resolveRef: "main",
	revealInFolder: "main",
	logMessage: "main",
	saveSettings: "main",
	loadSettings: "main",
	getEventApiState: "main",
	listThemes: "main",
	readTheme: "main",
	duplicateTheme: "main",
	revealThemesFolder: "main",
	writeTheme: "main",
	deleteTheme: "main",
	// Setup Wizard and self-update: the host's handlers answer that there is
	// nothing to set up or update (packages/desktop/src/host/mainRpc.ts).
	getSetupStatus: "main",
	installMcpIntegration: "main",
	completeSetup: "main",
	runPluginCommands: "main",
	dismissPluginInstall: "main",
	getUpdateState: "main",
	checkForUpdate: "main",
	downloadUpdate: "main",
	applyUpdate: "main",

	// In the contract, answered by neither the desktop app nor the host.
	exportHtml: "unavailable",
	exportPng: "unavailable",
	// The tab's path dialog picks files, not folders. A roadmap here is in the
	// project folder already.
	pickCheckFolder: "unavailable",
} as const satisfies Record<keyof MainRequests, BrowserRequestRoute>;

type Routes = typeof BROWSER_REQUEST_ROUTES;

/** The requests of one class. */
export type BrowserRequestsRouted<R extends BrowserRequestRoute> = {
	[K in keyof Routes]: Routes[K] extends R ? K : never;
}[keyof Routes];

/** The answer to an `ignored` request, whoever gives it. */
export const IGNORED_RESPONSE = {
	ok: true,
} as const satisfies MainRequests[BrowserRequestsRouted<"ignored">]["response"];

/**
 * True when `method` is a request of the desktop contract that the table
 * puts in class `route`. A name that is no such request is in no class.
 */
export function hasBrowserRoute<R extends BrowserRequestRoute>(
	method: string,
	route: R,
): method is BrowserRequestsRouted<R> {
	return (
		Object.hasOwn(BROWSER_REQUEST_ROUTES, method) &&
		BROWSER_REQUEST_ROUTES[method as keyof Routes] === route
	);
}

/** Requests a tab sends to the host, besides RoadmapRPCType["bun"]["requests"]. */
export interface BrowserHostRequests {
	"browser.hello": {
		params: Record<string, never>;
		response: {
			snapshot: DocSnapshot;
			events: IntegrationEvent[];
			appVersion: string;
			platform: string;
			homeDir: string;
			/** The directory agents may open and save roadmaps in, if any. */
			workspaceDir: string | null;
			pathSeparator: "/" | "\\";
		};
	};
	/** A tab's edit: its whole schema, built on host revision `baseRevision`.
	 *  The host takes it only when that is still its revision; otherwise the
	 *  tab rebases on the snapshot that is already on its way. */
	"browser.docSync": {
		params: { docKey: string; baseRevision: number; schema: RoadmapSchema };
		response:
			| { ok: true; revision: number }
			| { ok: false; reason: "stale" | "doc_changed" };
	};
	/** Directory listing for the tab's open / save dialogs. `path: null` lists
	 *  the workspace directory, or the home directory when there is none. */
	"browser.listDir": {
		params: { path: string | null };
		response: {
			path: string;
			parent: string | null;
			entries: DirEntry[];
			error?: string;
		};
	};
}

/** Requests the host sends to a tab. */
export interface BrowserTabRequests {
	/** Stands in for the native open / save dialog. `path: null` = cancelled. */
	"browser.pickPath": {
		params: {
			mode: "open" | "save";
			title: string;
			defaultPath?: string;
			defaultName?: string;
			extensions?: string[];
		};
		response: { path: string | null };
	};
}

/** Messages the host sends to a tab, besides RoadmapRPCType["webview"]["messages"]. */
export interface BrowserTabMessages {
	"browser.snapshot": DocSnapshot;
	/** The host is stopping on purpose: its agent session ended, or Ctrl+C in
	 *  the terminal. Sent just before the socket closes. A tab that finds no
	 *  host again a few seconds later tells the user why, once. */
	"browser.bye": { reason: "host-stopped" };
	/** A view command an agent tool issued on the host (cameraFitView,
	 *  revealNode): the window event to dispatch in the tab. */
	"browser.view":
		| { event: "roadraven:fit-view" }
		| {
				event: "roadraven:focus-node";
				detail: {
					nodeId: string;
					align: string;
					select: boolean;
					rename: boolean;
				};
		  };
}
