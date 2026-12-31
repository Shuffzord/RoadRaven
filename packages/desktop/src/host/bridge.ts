// The two RPC halves of the app, in one process. In the desktop app the
// renderer and the main process sit on either side of Electrobun's RPC; in
// the browser-mode host both run in this Node process, so a "request" is a
// function call:
//
//   renderer half (rpc.ts, loaded through ./electroview.ts) ── requestMain ──▶ main handlers
//   main half (the host)   ── requestRenderer / sendToRenderer ──▶ rpc.ts handlers
//
// Each half registers its table here; neither imports the other.

import type { BrowserRequestsRouted } from "../../../../shared/browserProtocol.ts";
import type { RoadmapRPCType } from "../../../../shared/types.ts";

type MainRequests = RoadmapRPCType["bun"]["requests"];
type RendererRequests = RoadmapRPCType["webview"]["requests"];
type RendererMessages = RoadmapRPCType["webview"]["messages"];

/**
 * The main-process request table. Every request of the desktop contract has an
 * entry (./mainRpc.ts): a handler, or null where the routing table
 * (shared/browserProtocol.ts) says browser mode does not offer the request. A
 * caller of the latter gets the same error as for a name that is no request
 * at all.
 */
export type MainHandlers = {
	[K in keyof MainRequests]: K extends BrowserRequestsRouted<"unavailable">
		? null
		: (
				params: MainRequests[K]["params"],
			) => MainRequests[K]["response"] | Promise<MainRequests[K]["response"]>;
};

/** The handler config rpc.ts passes to Electroview.defineRPC. */
export interface RendererHandlers {
	requests: {
		[K in keyof RendererRequests]: (
			params: RendererRequests[K]["params"],
		) => Promise<RendererRequests[K]["response"]>;
	};
	messages: {
		[K in keyof RendererMessages]?: (payload: RendererMessages[K]) => void;
	};
}

let mainHandlers: MainHandlers | null = null;
let rendererHandlers: RendererHandlers | null = null;

export function registerMainHandlers(handlers: MainHandlers | null): void {
	mainHandlers = handlers;
}

export function registerRendererHandlers(handlers: RendererHandlers): void {
	rendererHandlers = handlers;
}

/** True when `name` is a request the main half answers. */
function hasMainHandler(name: string): name is keyof MainRequests {
	return (
		mainHandlers !== null &&
		Object.hasOwn(mainHandlers, name) &&
		mainHandlers[name as keyof MainRequests] !== null
	);
}

/**
 * Calls a main-process handler. The handler starts synchronously, as a local
 * call should: the document's node allowlist, for one, reaches the event
 * server before the next live event is classified.
 */
export function requestMain(name: string, params: unknown): Promise<unknown> {
	if (!hasMainHandler(name)) {
		return Promise.reject(
			new Error(`No main-process handler for "${name}" in browser mode.`),
		);
	}
	const handler = mainHandlers?.[name] as
		| ((params: unknown) => unknown)
		| undefined;
	try {
		return Promise.resolve(handler?.(params));
	} catch (err) {
		return Promise.reject(err);
	}
}

export function requestRenderer<K extends keyof RendererRequests>(
	name: K,
	params: RendererRequests[K]["params"],
): Promise<RendererRequests[K]["response"]> {
	if (!rendererHandlers) {
		return Promise.reject(new Error("The document host is not loaded."));
	}
	return rendererHandlers.requests[name](params);
}

export function sendToRenderer<K extends keyof RendererMessages>(
	name: K,
	payload: RendererMessages[K],
): void {
	rendererHandlers?.messages[name]?.(payload);
}
