import { existsSync } from "node:fs";
import { isOpenableExternalUrl } from "../../../../../shared/externalUrl.ts";
import type { RoadmapRPCType } from "../../../../../shared/types.ts";
import { bunLogger } from "../logging";
import { openExternal, showItemInFolder } from "../platform/shell";
import { setMainWindowTitle } from "../platform/window";

type BunRequests = RoadmapRPCType["bun"]["requests"];
type RpcHandler<K extends keyof BunRequests> = (
	params: BunRequests[K]["params"],
) => BunRequests[K]["response"] | Promise<BunRequests[K]["response"]>;

export interface WindowRpcContext {
	// What setMainWindowTitle takes, so that the browser-mode host's stand-in
	// for the window (src/host/index.ts) is checked against it like the
	// desktop app's window.
	getMainWindow: () => Parameters<typeof setMainWindowTitle>[0];
}

// -- v0.8.2 file UX: window title + reveal-in-folder ---------------------------

export function createWindowRpcHandlers(ctx: WindowRpcContext): {
	setWindowTitle: RpcHandler<"setWindowTitle">;
	revealInFolder: RpcHandler<"revealInFolder">;
	openExternal: RpcHandler<"openExternal">;
} {
	return {
		// setWindowTitle: renderer mirrors the open file's identity into the OS
		// title bar (F2).
		setWindowTitle: ({ title }) => {
			setMainWindowTitle(ctx.getMainWindow(), title);
		},

		// revealInFolder: only paths that exist reach the platform seam — the OS
		// call is fire-and-forget, so this is the one check that can fail loudly.
		revealInFolder: ({ path }) => {
			if (!existsSync(path)) {
				bunLogger.warn`revealInFolder: ${path} does not exist`;
				return { ok: false };
			}
			return showItemInFolder(path);
		},

		// openExternal: only https:// URLs reach the browser — the renderer is
		// the only caller, but a file:/javascript: URL must never get this far.
		openExternal: ({ url }) => {
			if (!isOpenableExternalUrl(url)) {
				bunLogger.warn`openExternal: refused non-https url ${url}`;
				return { ok: false };
			}
			return openExternal(url);
		},
	};
}
