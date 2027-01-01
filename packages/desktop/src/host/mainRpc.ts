// The main-process request table of the browser-mode host: the desktop app's
// own handlers (src/bun/rpc/*) where the request means the same thing on a
// machine without a window, and inert answers for what only the desktop app
// has (the Setup Wizard, the self-updater). Mirrors the table in
// src/bun/index.ts.

import { getLogger } from "@logtape/logtape";
import type { RoadmapRPCType } from "../../../../shared/types.ts";
import { createCheckRpcHandlers } from "../bun/rpc/checkRpc";
import { createDialogRpcHandlers } from "../bun/rpc/dialogRpc";
import { createEventApiRpcHandlers } from "../bun/rpc/eventApiRpc";
import { createFileRpcHandlers, type FileRpcContext } from "../bun/rpc/fileRpc";
import { createThemeRpcHandlers } from "../bun/rpc/setupRpc";
import { createShareRpcHandlers } from "../bun/rpc/shareRpc";
import {
	createWindowRpcHandlers,
	type WindowRpcContext,
} from "../bun/rpc/windowRpc";
import { loadSettings, saveSettings } from "../bun/settings";
import type { MainHandlers } from "./bridge";
import { refuseChangedRoadmap } from "./replaceGuard";

type EventApiState =
	RoadmapRPCType["bun"]["requests"]["getEventApiState"]["response"];

export function createMainHandlers(
	// The shared handlers' own contexts: the host's stand-in for the main
	// window has to be what each of them asks of a window.
	ctx: FileRpcContext &
		WindowRpcContext & {
			version: string;
			getEventApiState: () => EventApiState;
			/** The file holds all of the open roadmap (documentHost.ts fileIsCurrent). */
			fileIsCurrent: (filePath: string | undefined) => boolean;
		},
): MainHandlers {
	const noUpdates = () => ({ status: "idle" as const });
	const file = createFileRpcHandlers(ctx);
	return {
		logMessage: ({ level, category, message, data }) => {
			getLogger(category)[level](message, data ? { ...data } : undefined);
		},

		...file,
		// The two places where the host answers differently from the app.
		// A save of a file that already holds everything writes nothing: it
		// would only undo what another program wrote there meanwhile.
		saveFile: (params) =>
			ctx.fileIsCurrent(params.filePath)
				? { ok: true as const }
				: file.saveFile(params),
		// An agent's createRoadmap is stopped here when the roadmap changed
		// while it waited for its turn (./replaceGuard.ts).
		newFile: (params) => {
			refuseChangedRoadmap();
			return file.newFile(params);
		},
		...createDialogRpcHandlers(),
		...createShareRpcHandlers(),
		...createCheckRpcHandlers(),
		...createWindowRpcHandlers(ctx),
		...createEventApiRpcHandlers({
			getEventServerHandle: ctx.getEventServerHandle,
			getState: ctx.getEventApiState,
		}),

		saveSettings: ({ settings }) => {
			saveSettings(settings);
			return { success: true };
		},
		loadSettings: () => ({ settings: loadSettings() }),

		...createThemeRpcHandlers(),

		// Setup Wizard: it registers the MCP server with an agent. Here the MCP
		// server is what started the host, so there is nothing to set up and the
		// wizard must never open (firstRun) or offer the plugin.
		getSetupStatus: () => ({
			firstRun: false,
			claudeDetected: false,
			mcpServerAvailable: false,
			mcpInstalled: true,
			appVersion: ctx.version,
			openCodeDetected: false,
			openCodeInstalled: false,
			pluginInstalled: false,
			offerPluginInstall: false,
		}),
		installMcpIntegration: () => ({ ok: false, steps: [] }),
		completeSetup: () => ({ ok: true }),
		runPluginCommands: () => ({ ok: false, steps: [] }),
		dismissPluginInstall: () => ({ ok: true }),

		// Self-update belongs to the packaged desktop app; the npm package is
		// updated by the package manager that ran it.
		getUpdateState: noUpdates,
		checkForUpdate: noUpdates,
		downloadUpdate: noUpdates,
		applyUpdate: () => ({
			ok: false,
			error: "Updates are installed with npm in browser mode.",
		}),

		// `unavailable` in the routing table (shared/browserProtocol.ts), which
		// is what makes these null: in the contract, answered by neither the
		// desktop app nor the host.
		exportHtml: null,
		exportPng: null,
		pickCheckFolder: null,
	};
}
