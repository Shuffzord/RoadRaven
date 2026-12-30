// The RoadRaven host: what the MCP server starts in its own Node process when
// no desktop app is running (browser mode). Built to one file,
// plugins/claude-code/dist/host.js, by vite.host.config.ts.
//
// It is the desktop app without Electrobun. The same event server, agent
// gates, file handlers, stores and agent dispatcher run here on plain Node:
//
//   MCP tool ── ws://127.0.0.1:<port> ──▶ startEventServer (src/bun/eventServer.ts)
//     └▶ agentRequestHandler (src/bun) ──▶ the document (./documentHost.ts:
//        the renderer's stores and dispatcher, in this process)
//   browser tab ── /rpc ──▶ ./tabRouter.ts ──▶ the document / the main handlers
//
// Electrobun's two modules are replaced at build time: `electrobun/view` by
// ./electroview.ts, src/bun/platform/* by ./platform/*.

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getLogger } from "@logtape/logtape";
import { BROWSER_TOKEN_PARAM } from "../../../../shared/browserProtocol.ts";
import type {
	HostHandle,
	HostOptions,
} from "../../../../shared/hostContract.ts";
import type { RoadmapRPCType } from "../../../../shared/types.ts";
import { agentRequestHandler } from "../bun/agentRequestHandler";
import type { AgentRequest } from "../bun/eventSchema";
import {
	DEFAULT_PORT,
	type EventServerHandle,
	PORT_FALLBACK_RANGE,
	startEventServer,
} from "../bun/eventServer";
import { stopAllWatchers } from "../bun/fileWatcher";
import { addWorkspaceRoot, flushPending } from "../bun/saveFile";
import {
	deleteSentinel,
	getSentinelPath,
	type SentinelShape,
} from "../bun/sentinel";
import { getUserDataDir, loadSettings } from "../bun/settings";
import { startThemeWatcher, stopThemeWatcher } from "../bun/themeWatcher";
import {
	registerMainHandlers,
	requestRenderer,
	sendToRenderer,
} from "./bridge";
import {
	currentDialogRequester,
	type DialogRequester,
	withDialogRequester,
} from "./dialogRequester";
import {
	flushOpenDocument,
	hasUnsavedUntitledEdits,
	installHostWindow,
	isUntitledDocument,
	onExternalFileChange,
	startDocumentHost,
	writeRecoveryFile,
} from "./documentHost";
import { createFrontHandler } from "./httpFront";
import { setupHostLogging } from "./logging";
import { createMainHandlers } from "./mainRpc";
import { openInDefaultApp } from "./openBrowser";
import { canonicalPath, hostRules, loadOrCreateToken } from "./security";
import { type BoundServer, bindNodeServer } from "./serve";
import { createTabRouter, type TabRouter } from "./tabRouter";

const log = getLogger(["roadraven", "host"]);

type AgentResult =
	RoadmapRPCType["webview"]["requests"]["agentRequest"]["response"];
type EventApiState =
	RoadmapRPCType["bun"]["requests"]["getEventApiState"]["response"];

/** A second open request this soon after one is the same wish, not another. */
const OPEN_BROWSER_DEBOUNCE_MS = 3000;

export type { HostHandle, HostOptions };

/** Thrown by startHost when every candidate port is taken. */
export class HostPortInUseError extends Error {
	readonly code = "EADDRINUSE";
	constructor(readonly attempted: number[]) {
		super(`RoadRaven could not bind a port (tried ${attempted.join(", ")}).`);
		this.name = "HostPortInUseError";
	}
}

// The document lives in module state (the renderer's stores), so a process
// holds one host at a time.
let running = false;

/** ROADRAVEN_EVENT_PORT, then settings.json's eventApi.port, else null. */
function configuredPort(): number | null {
	const envRaw = process.env.ROADRAVEN_EVENT_PORT;
	if (envRaw) {
		const envPort = Number(envRaw);
		if (!Number.isNaN(envPort)) return envPort;
		log.warn`ROADRAVEN_EVENT_PORT="${envRaw}" is not a number; ignoring`;
	}
	return loadSettings().eventApi?.port ?? null;
}

function requestedPort(opts: HostOptions): {
	port: number;
	isUserSpecified: boolean;
} {
	if (opts.port !== undefined) {
		return {
			port: opts.port,
			isUserSpecified: opts.userSpecifiedPort === true,
		};
	}
	const configured = configuredPort();
	return {
		port: configured ?? DEFAULT_PORT,
		isUserSpecified: opts.userSpecifiedPort ?? configured !== null,
	};
}

/**
 * src/bun/sentinel.ts's writeSentinel for a file that holds the token: the
 * temporary file is created owner-only, then renamed over the sentinel, so
 * there is no moment at which another user can read it.
 */
function writePrivateSentinel(data: SentinelShape): void {
	const path = getSentinelPath();
	const tmp = `${path}.${process.pid}.tmp`;
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
	renameSync(tmp, path);
}

/** Keeps an untitled roadmap with edits from vanishing when the host stops. */
async function rescueUntitled(workspaceDir: string | null): Promise<void> {
	const dir = workspaceDir ?? join(getUserDataDir(), "recovered");
	const path = await writeRecoveryFile(dir);
	if (path) {
		log.warn`The untitled roadmap was never saved to a file. RoadRaven is stopping, so it was written to ${path}`;
	}
}

const PATH_TOOLS = new Set(["openFile", "saveFileAs"]);

/**
 * openFile / saveFileAs with their path as the file system sees it
 * (./security.ts canonicalPath): a relative path is taken from the workspace
 * directory, and symlinks are resolved before agentRequestHandler's path
 * gate compares strings, so a link inside the workspace cannot lead an agent
 * out of it.
 */
function withCanonicalPath(
	request: AgentRequest,
	workspaceDir: string | null,
): AgentRequest {
	const path = request.params.path;
	if (!PATH_TOOLS.has(request.method) || typeof path !== "string") {
		return request;
	}
	const base = workspaceDir ?? process.cwd();
	return {
		...request,
		params: { ...request.params, path: canonicalPath(path, base) },
	};
}

/**
 * agentRpcHandler's saveFileAs error text describes the desktop app ("always
 * opens a native dialog; the path argument is not used"). Here the path IS
 * used, so a refusal says why, in the same error code.
 */
function describeSaveAsFailure(result: AgentResult): AgentResult {
	if (result.ok || result.code !== "save_error") return result;
	const requester = currentDialogRequester();
	const refusal = requester?.kind === "agent" ? requester.refusal : undefined;
	return {
		...result,
		error: refusal
			? `Cannot save there: ${refusal}.`
			: "The roadmap was not saved.",
		hint: "In browser mode saveFileAs writes to the path you pass. Use an absolute path ending in .json, in an existing directory inside the workspace; an existing file is replaced only when it is a roadmap.",
	};
}

/**
 * Starts the host: binds the port, serves the Event API, the web app and the
 * tabs' channel, opens the boot file and writes the sentinel that tells MCP
 * servers where to connect. Rejects with HostPortInUseError when it cannot
 * bind; nothing is left running then. Call `stop()` before the process
 * exits — the host installs no signal handlers of its own.
 */
export async function startHost(opts: HostOptions): Promise<HostHandle> {
	if (running) {
		throw new Error("A RoadRaven host is already running in this process.");
	}
	running = true;
	// As the file system sees it, so that it compares equal to the agent
	// paths that withCanonicalPath resolves.
	const workspaceDir = opts.workspaceDir
		? canonicalPath(opts.workspaceDir, process.cwd())
		: null;

	// Everything stop() has to undo, filled in as the start gets that far; a
	// start that fails midway runs the same stop().
	let stopLogging: (() => Promise<void>) | null = null;
	let bound: BoundServer | null = null;
	let uninstallWindow: (() => void) | null = null;
	let tabs: TabRouter | null = null;
	let eventServer: EventServerHandle | null = null;
	let stopDocument: (() => void) | null = null;
	let stopped: Promise<void> | null = null;

	const shutdown = async (): Promise<void> => {
		const steps: Array<() => void | Promise<void>> = [
			// Servers first: no new edit can arrive while the last are written.
			() => tabs?.stop(),
			() => eventServer?.stop(),
			() => bound?.close(),
			// The document's own pending edits, through its autosave; then the
			// main half's last-saved copy, as the desktop app does on quit.
			async () => {
				if (!stopDocument) return;
				await flushOpenDocument();
				await rescueUntitled(workspaceDir);
				stopDocument();
			},
			stopAllWatchers,
			flushPending,
			// Only now may another process take over as host: the file is at rest.
			deleteSentinel,
			stopThemeWatcher,
			() => registerMainHandlers(null),
			() => uninstallWindow?.(),
			() => stopLogging?.(),
		];
		for (const step of steps) {
			try {
				await step();
			} catch (err) {
				log.warn`shutdown step failed: ${String(err)}`;
			}
		}
		running = false;
	};
	const stop = (): Promise<void> => {
		stopped ??= shutdown();
		return stopped;
	};

	try {
		stopLogging = await setupHostLogging(
			opts.log ?? ((line) => process.stderr.write(`${line}\n`)),
		);

		const { port: firstPort, isUserSpecified } = requestedPort(opts);
		const candidates = isUserSpecified
			? [firstPort]
			: Array.from({ length: PORT_FALLBACK_RANGE }, (_, i) => firstPort + i);
		const server = await bindNodeServer(candidates, "127.0.0.1");
		if (!server) throw new HostPortInUseError(candidates);
		bound = server;

		const url = `http://127.0.0.1:${server.port}/`;
		const token = loadOrCreateToken(getUserDataDir());
		const browserUrl = `${url}?t=${token}`;
		let lastOpenAt = 0;
		const openBrowser = (): void => {
			if (Date.now() - lastOpenAt < OPEN_BROWSER_DEBOUNCE_MS) return;
			lastOpenAt = Date.now();
			openInDefaultApp(browserUrl);
		};

		uninstallWindow = installHostWindow();
		const router = createTabRouter({
			version: opts.version,
			workspaceDir,
		});
		tabs = router;
		server.setFront(
			createFrontHandler({
				rules: hostRules(server.port, process.env.ROADRAVEN_ALLOWED_HOSTS),
				token,
				webDir: resolve(opts.webDir),
				onTab: (ws) => router.accept(ws),
			}),
		);

		// The "main window" the shared main-process modules talk to: requests
		// and pushes to the renderer are calls into the document in this
		// process. Tabs are served by the tab router, not through here. It is
		// passed as it is, so each of those modules checks it against the
		// part of a window it uses (FileRpcWindow in src/bun/rpc/fileRpc.ts,
		// MainWindowLike in src/bun/agentRequestHandler.ts, ...).
		const mainWindow = {
			// A browser tab names itself (document.title).
			setTitle: (): void => undefined,
			// The rest of what src/bun/platform/window.ts asks of a window that
			// is given a title. Nothing in the host closes or listens to one.
			close: (): void => undefined,
			on: (): void => undefined,
			// revealNode's raise. The tabs get the reveal as a view command; a
			// browser tab cannot be raised from outside, only opened.
			activate: (): void => {
				if (opts.openBrowser === true && router.count() === 0) openBrowser();
			},
			webview: {
				rpc: {
					request: {
						agentRequest: async (params: {
							tool: string;
							args: Record<string, unknown>;
						}): Promise<AgentResult> => {
							if (params.tool === "openFile" && hasUnsavedUntitledEdits()) {
								return {
									ok: false,
									error:
										"The open roadmap is untitled and has unsaved changes.",
									code: "autosave_timeout",
									hint: "Call saveFileAs(path) to keep it, or createRoadmap to discard it, then retry openFile.",
								};
							}
							if (params.tool === "saveFile" && isUntitledDocument()) {
								// The dispatcher answers ok and leaves the write to a
								// Save As dialog; here nobody would see one.
								return {
									ok: false,
									error: "The roadmap is untitled: it has no file to save to.",
									code: "save_error",
									hint: "Call saveFileAs(path) with a path inside the workspace folder; later edits then save on their own.",
								};
							}
							const result = await requestRenderer("agentRequest", params);
							return params.tool === "saveFileAs"
								? describeSaveAsFailure(result)
								: result;
						},
					},
					send: {
						pushOwnershipMap: (): void => undefined,
						pushEventLog: (
							msg: RoadmapRPCType["webview"]["messages"]["pushEventLog"],
						): void => sendToRenderer("pushEventLog", msg),
						pushFileChanged: (msg: {
							path: string;
							mainPath?: string;
						}): void => {
							void onExternalFileChange(msg);
						},
					},
				},
			},
		};

		let connectedCount = 0;
		const eventApiState = (): EventApiState => ({
			status: "listening",
			port: server.port,
			connectedCount,
			errorMessage: null,
		});

		const started = await startEventServer({
			requestedPort: firstPort,
			isUserSpecified,
			appVersion: opts.version,
			// There is no Setup Wizard copy here; a producer of another version
			// is another MCP server process, which a restart of its agent fixes.
			isWizardCopyCurrent: () => true,
			serve: server.serve,
			// Live events go to the document only; tabs see the result as a
			// snapshot and as the event-log entries the document appends.
			onFlush: (updates) => sendToRenderer("pushStatusUpdate", { updates }),
			onEvent: (event) => sendToRenderer("pushEventLog", { events: [event] }),
			onError: (err) => router.broadcast("pushEventApiError", err),
			onConnectionChange: (count) => {
				connectedCount = count;
				router.broadcast("pushEventApiState", eventApiState());
			},
			onAgentRequest: (ws, sent) => {
				const request = withCanonicalPath(sent, workspaceDir);
				// saveFileAs: the agent's path has to reach the save dialog's
				// stand-in (./platform/dialogs.ts) past two unchanged modules.
				const path = request.params.path;
				if (request.method === "saveFileAs" && typeof path === "string") {
					const requester: DialogRequester = { kind: "agent", path };
					void withDialogRequester(requester, () =>
						agentRequestHandler(ws, request, mainWindow),
					);
					return;
				}
				void agentRequestHandler(ws, request, mainWindow);
			},
		});
		if (!started.ok) throw new HostPortInUseError(started.attempted);
		eventServer = started.handle;

		if (workspaceDir) addWorkspaceRoot(workspaceDir);
		registerMainHandlers(
			createMainHandlers({
				version: opts.version,
				getMainWindow: () => mainWindow,
				getEventServerHandle: () => eventServer,
				getEventApiState: eventApiState,
			}),
		);

		stopDocument = await startDocumentHost(workspaceDir);
		startThemeWatcher((ids) => router.broadcast("pushThemesChanged", { ids }));

		// The MCP server connects to `url` as given, so the token rides along
		// and a server that predates the token (it reads the same field) still
		// gets in. The file therefore holds the secret: private from the start.
		writePrivateSentinel({
			port: server.port,
			url: `ws://127.0.0.1:${server.port}/?${BROWSER_TOKEN_PARAM}=${token}`,
			startedAt: new Date().toISOString(),
			pid: process.pid,
			mode: "browser",
			browserUrl,
		});

		log.info`host listening on ${url} (workspace: ${workspaceDir ?? "none"})`;
		if (opts.openBrowser === true) openBrowser();

		return {
			port: server.port,
			url,
			browserUrl,
			stop,
			openBrowser,
			tabCount: () => router.count(),
		};
	} catch (err) {
		await stop();
		throw err;
	}
}
