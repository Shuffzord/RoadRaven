// Stand-in for Electrobun's view API in a browser tab (browser mode). The web
// build (vite.web.config.ts) resolves the renderer's one platform import, in
// src/mainview/rpc.ts, to this file, so the unmodified app talks to the
// RoadRaven host over a WebSocket instead of to the Bun process.
//
// Only what rpc.ts uses is here: `Electroview.defineRPC(config)`,
// `new Electroview({ rpc })`, `rpc.request.<name>(params)` and
// `rpc.send.<name>(payload)`.

import {
	type BrowserRequestsRouted,
	hasBrowserRoute,
	IGNORED_RESPONSE,
} from "../../../../../shared/browserProtocol";
import { isOpenableExternalUrl } from "../../../../../shared/externalUrl";
import type { RoadmapRPCType } from "../../../../../shared/types";
import { downloadJson } from "../share/download";
import type { HandlerTable } from "./hostLink";
import { hostLink } from "./hostLink";
import { pickPath } from "./pathDialogStore";

// What becomes of each request the app makes is in one table,
// BROWSER_REQUEST_ROUTES (shared/browserProtocol.ts), which the host reads too.

type MainRequests = RoadmapRPCType["bun"]["requests"];
type Forward = (params?: unknown) => Promise<unknown>;

/**
 * Wraps the calls that replace or save the document (docSync.ts): the tab's
 * unsent edits have to reach the host before them, and the tab must know
 * which host state their answer stands for.
 */
export type DocumentGate = (
	method: string,
	params: unknown,
	forward: Forward,
) => Promise<unknown>;

let documentGate: DocumentGate | null = null;

export function setDocumentGate(gate: DocumentGate | null): void {
	documentGate = gate;
}

// The `tab` requests: answered here; the host has no window, title bar or
// file dialog.
const TAB_LOCAL: {
	[K in BrowserRequestsRouted<"tab">]: (
		params: MainRequests[K]["params"],
	) => MainRequests[K]["response"] | Promise<MainRequests[K]["response"]>;
} = {
	// "" = cancelled, as the native picker answers.
	openFilePicker: async () => {
		const picked = await pickPath({
			mode: "open",
			title: "Open roadmap",
			extensions: ["json"],
		});
		return picked.path ?? "";
	},
	// The browser asks where to, or puts it with the other downloads.
	saveCopy: ({ json, defaultName }) => {
		downloadJson(json, defaultName);
		return { path: defaultName };
	},
	setWindowTitle: ({ title }) => {
		document.title = title;
	},
	// Same rule as the desktop (src/bun/rpc/windowRpc.ts): https only.
	openExternal: ({ url }) => {
		if (!isOpenableExternalUrl(url)) return { ok: false };
		window.open(url, "_blank", "noopener,noreferrer");
		return { ok: true };
	},
};

// A Save As sits behind the path dialog for as long as the user takes.
const UNTIMED: ReadonlySet<string> = new Set<keyof MainRequests>([
	"saveFileAs",
]);

function call(
	method: string,
	params: unknown,
	maxRequestTime: number | undefined,
): Promise<unknown> {
	if (hasBrowserRoute(method, "tab")) {
		const local = TAB_LOCAL[method];
		return Promise.resolve().then(() => local(params as never));
	}
	// setNodeAllowlist: sending every node id on each structural edit would be
	// for nothing.
	if (hasBrowserRoute(method, "ignored")) {
		return Promise.resolve(IGNORED_RESPONSE);
	}
	const forward: Forward = (sent = params) =>
		hostLink().request(method, sent, {
			timeoutMs: UNTIMED.has(method) ? null : maxRequestTime,
		});
	if (documentGate && hasBrowserRoute(method, "document")) {
		return documentGate(method, params, forward);
	}
	return forward();
}

/** `rpc.request.loadFile(params)` → `call("loadFile", params)`. */
function byName<T>(make: (name: string) => T): Record<string, T> {
	return new Proxy(
		{},
		{
			get: (_target, name) =>
				// A thenable check on the proxy itself must not become a call.
				typeof name === "string" && name !== "then" ? make(name) : undefined,
		},
	) as Record<string, T>;
}

export interface TabRpc {
	request: Record<string, (params?: unknown) => Promise<unknown>>;
	send: Record<string, (payload?: unknown) => void>;
	handlers: HandlerTable;
}

export interface TabRpcConfig {
	maxRequestTime?: number;
	handlers: HandlerTable;
}

export class Electroview<T extends TabRpc = TabRpc> {
	rpc?: T;

	constructor(config: { rpc: T }) {
		this.rpc = config.rpc;
		hostLink().attachApp(config.rpc.handlers);
	}

	static defineRPC<_Schema = unknown>(config: TabRpcConfig): TabRpc {
		return {
			request: byName(
				(method) => (params) => call(method, params, config.maxRequestTime),
			),
			send: byName((name) => (payload) => hostLink().send(name, payload)),
			handlers: config.handlers,
		};
	}
}
