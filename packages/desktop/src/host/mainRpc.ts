// The main-process request table of the browser-mode host: the desktop app's
// own handlers (src/bun/rpc/*) where the request means the same thing on a
// machine without a window, and inert answers for what only the desktop app
// has (the Setup Wizard, the self-updater). Mirrors the table in
// src/bun/index.ts.

import { getLogger } from "@logtape/logtape";
import type { RoadmapRPCType } from "../../../../shared/types.ts";
import type { EventServerHandle } from "../bun/eventServer";
import { createDialogRpcHandlers } from "../bun/rpc/dialogRpc";
import { createEventApiRpcHandlers } from "../bun/rpc/eventApiRpc";
import { createFileRpcHandlers, type MainWindow } from "../bun/rpc/fileRpc";
import { createThemeRpcHandlers } from "../bun/rpc/setupRpc";
import { createWindowRpcHandlers } from "../bun/rpc/windowRpc";
import { loadSettings, saveSettings } from "../bun/settings";
import type { MainHandlers } from "./bridge";

type EventApiState =
	RoadmapRPCType["bun"]["requests"]["getEventApiState"]["response"];

export function createMainHandlers(ctx: {
	version: string;
	getMainWindow: () => MainWindow;
	getEventServerHandle: () => EventServerHandle | null;
	getEventApiState: () => EventApiState;
}): MainHandlers {
	const noUpdates = () => ({ status: "idle" as const });
	return {
		logMessage: ({ level, category, message, data }) => {
			getLogger(category)[level](message, data ? { ...data } : undefined);
		},

		...createFileRpcHandlers(ctx),
		...createDialogRpcHandlers(),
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
	};
}
