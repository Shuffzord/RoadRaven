// Wire contract between a browser tab and the RoadRaven host that the MCP
// server starts when no desktop app is running (browser mode). The host holds
// the document; a tab mirrors it. Both sides import this file, the same way
// they share the RPC contract in ./types.ts.
//
// Transport: one WebSocket per tab at BROWSER_RPC_PATH, authenticated by the
// host's token (BROWSER_TOKEN_PARAM in the query string). Every frame is one
// JSON object of the BrowserFrame union below.

import type { RoadmapSchema } from "../packages/core/src/schema.ts";
import type { IntegrationEvent } from "./types.ts";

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
			error?: { message: string };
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
	linkedFiles: string[];
	liveEventMeta: Record<
		string,
		{ lastEventAt: number; source?: string; meta?: Record<string, unknown> }
	>;
}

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
