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
import { stopReading } from "../bun/checks/git";
import { killRunningChecks } from "../bun/checks/runCommand";
import type { AgentRequest } from "../bun/eventSchema";
import {
	type EventServerHandle,
	PORT_FALLBACK_RANGE,
	resolveEventPort,
	startEventServer,
} from "../bun/eventServer";
import { stopAllWatchers } from "../bun/fileWatcher";
import { addWorkspaceRoot } from "../bun/saveFile";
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
	fileIsCurrent,
	flushOpenDocument,
	guardAgentReplace,
	hasUnsavedUntitledEdits,
	installWindowGlobal,
	isUntitledDocument,
	onExternalFileChange,
	openRoadmapWatch,
	startDocumentHost,
	writeRecoveryFile,
} from "./documentHost";
import { type FirstToolOpener, firstToolOpener } from "./firstToolBrowser";
import { createFrontHandler } from "./httpFront";
import { setupHostLogging } from "./logging";
import { createMainHandlers } from "./mainRpc";
import { type BoundServer, bindNodeServer } from "./nodeServer";
import { openInDefaultApp } from "./openBrowser";
import { withReplaceGuard } from "./replaceGuard";
import { canonicalPath, hostRules, loadOrCreateToken } from "./security";
import { createTabRouter, type TabRouter } from "./tabRouter";

const log = getLogger(["roadraven", "host"]);

type AgentResult =
	RoadmapRPCType["webview"]["requests"]["agentRequest"]["response"];
type EventApiState =
	RoadmapRPCType["bun"]["requests"]["getEventApiState"]["response"];

/** A second open request this soon after one is the same wish, not another. */
const OPEN_BROWSER_DEBOUNCE_MS = 3000;

/** How long stop() waits for a git that is still reading. */
const GIT_GRACE_MS = 2000;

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

/**
 * An explicit `opts.port` first; otherwise the desktop app's precedence
 * (resolveEventPort). `opts.userSpecifiedPort` overrides what either says
 * about scanning on.
 */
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
	const configured = resolveEventPort(
		process.env.ROADRAVEN_EVENT_PORT,
		() => loadSettings().eventApi?.port,
		log,
	);
	return {
		port: configured.port,
		isUserSpecified: opts.userSpecifiedPort ?? configured.isUserSpecified,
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

/** Keeps edits that are in no file from vanishing when the host stops. */
async function rescueUnsaved(workspaceDir: string | null): Promise<void> {
	const dir = workspaceDir ?? join(getUserDataDir(), "recovered");
	const path = await writeRecoveryFile(dir);
	if (path) {
		log.warn`The open roadmap has changes that are in no file: it was never saved, or the last save failed. RoadRaven is stopping, so it was written to ${path}`;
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
	const agent = requester?.kind === "agent" ? requester : undefined;
	if (agent?.replaced) {
		return {
			...result,
			error:
				"The roadmap that was open when saveFileAs was called has been replaced, so nothing was saved.",
			hint: "Call getOpenFile to see what is open now.",
		};
	}
	const refusal = agent?.refusal;
	return {
		...result,
		error: refusal
			? `Cannot save there: ${refusal}.`
			: "The roadmap was not saved.",
		hint: "In browser mode saveFileAs writes to the path you pass. Use an absolute path ending in .json, in an existing directory inside the workspace; an existing file is replaced only when it is a roadmap.",
	};
}

/**
 * The dispatcher answers saveFile with ok as soon as it has asked for the
 * save. Here the answer waits for the write, so an agent is not told ok for
 * a file that could not be written, or whose turn has not come because a
 * tab's dialog is open. (The write the dispatcher asked for is the one that
 * is waited for: a save of a file that holds everything writes nothing.)
 */
async function savedOrNot(result: AgentResult): Promise<AgentResult> {
	if (!result.ok || (await flushOpenDocument())) return result;
	return {
		ok: false,
		error: "The roadmap could not be written to its file.",
		code: "save_error",
		hint: "Retry saveFile in a few seconds (another file operation, such as a Save As dialog in a tab, may be in the way), or call saveFileAs(path) to write it somewhere else.",
	};
}

/**
 * An agent's createRoadmap on its way to the dispatcher, which would replace
 * the open roadmap without a look at it (./documentHost.ts guardAgentReplace
 * says what would be lost). The two refusals use the codes openFile gives
 * for the same two reasons.
 */
async function createRoadmapGuarded(
	params: Parameters<typeof forwardAgentTool>[0],
): Promise<AgentResult> {
	const guard = await guardAgentReplace();
	if (!guard) {
		return {
			ok: false,
			error:
				"The open roadmap has changes that could not be written to its file, so it stays open.",
			code: "autosave_timeout",
			hint: "Retry in a few seconds, or call saveFileAs(path) to write it somewhere else first.",
		};
	}
	try {
		const result = await withReplaceGuard(guard, () =>
			requestRenderer("agentRequest", params),
		);
		if (!guard.refused) return result;
	} catch (err) {
		if (!guard.refused) throw err;
	}
	return {
		ok: false,
		error:
			"The roadmap changed while createRoadmap waited for another file operation to finish, so it was not replaced.",
		code: "stale_write",
		hint: "Read it again (getRoadmap), then call createRoadmap again if it should still be replaced.",
	};
}

/**
 * An agent tool call on its way to the document (the renderer's dispatcher,
 * in this process), with the answers that only browser mode gives.
 */
async function forwardAgentTool(params: {
	tool: string;
	args: Record<string, unknown>;
}): Promise<AgentResult> {
	if (params.tool === "openFile" && hasUnsavedUntitledEdits()) {
		return {
			ok: false,
			error: "The open roadmap is untitled and has unsaved changes.",
			code: "autosave_timeout",
			hint: "Call saveFileAs(path) to keep it, or createRoadmap to discard it, then retry openFile.",
		};
	}
	if (params.tool === "saveFile" && isUntitledDocument()) {
		// The dispatcher answers ok and leaves the write to a Save As dialog;
		// here nobody would see one.
		return {
			ok: false,
			error: "The roadmap is untitled: it has no file to save to.",
			code: "save_error",
			hint: "Call saveFileAs(path) with a path inside the workspace folder; later edits then save on their own.",
		};
	}
	if (params.tool === "createRoadmap") return createRoadmapGuarded(params);
	const result = await requestRenderer("agentRequest", params);
	if (params.tool === "saveFile") return savedOrNot(result);
	return params.tool === "saveFileAs" ? describeSaveAsFailure(result) : result;
}

/**
 * The stand-in for the desktop app's main window, which the shared
 * main-process modules talk to: requests and pushes to the renderer are calls
 * into the document in this process. Tabs are served by the tab router, not
 * through here. It is passed as it is, so each of those modules checks it
 * against the part of a window it uses (FileRpcWindow in
 * src/bun/rpc/fileRpc.ts, MainWindowLike in src/bun/agentRequestHandler.ts,
 * ...). Not to be confused with the global `window` of the renderer modules
 * (./documentHost.ts installWindowGlobal).
 */
function createMainWindowStandIn(activate: () => void) {
	return {
		// A browser tab names itself (document.title).
		setTitle: (): void => undefined,
		// The rest of what src/bun/platform/window.ts asks of a window that
		// is given a title. Nothing in the host closes or listens to one.
		close: (): void => undefined,
		on: (): void => undefined,
		activate,
		webview: {
			rpc: {
				request: { agentRequest: forwardAgentTool },
				send: {
					pushOwnershipMap: (): void => undefined,
					pushEventLog: (
						msg: RoadmapRPCType["webview"]["messages"]["pushEventLog"],
					): void => sendToRenderer("pushEventLog", msg),
					pushFileChanged: (msg: { path: string; mainPath?: string }): void => {
						void onExternalFileChange(msg);
					},
				},
			},
		},
	};
}

type MainWindowStandIn = ReturnType<typeof createMainWindowStandIn>;

/**
 * Everything stop() has to undo, filled in as the start gets that far; a
 * start that fails midway runs the same stop().
 */
interface Started {
	stopLogging: (() => Promise<void>) | null;
	bound: BoundServer | null;
	uninstallWindowGlobal: (() => void) | null;
	tabs: TabRouter | null;
	eventServer: EventServerHandle | null;
	stopDocument: (() => void) | null;
	firstTool: FirstToolOpener | null;
}

/** Undoes what `started` holds. A step that fails does not stop the next. */
async function shutdown(
	started: Started,
	workspaceDir: string | null,
): Promise<void> {
	const steps: Array<() => void | Promise<void>> = [
		() => started.firstTool?.cancel(),
		// Servers first: no new edit can arrive while the last are written.
		() => started.tabs?.stop(),
		() => started.eventServer?.stop(),
		killRunningChecks,
		// git works in the project's folder, which Windows then does not let go.
		() => stopReading(GIT_GRACE_MS),
		() => started.bound?.close(),
		// Only what the document still has to save, through its own autosave
		// (which also waits for a write in flight). The desktop app's
		// flushPending() is not called here: it rewrites the last saved copy
		// whether or not anything changed, and with the watchers stopping that
		// would undo a save another program made a moment ago.
		async () => {
			if (!started.stopDocument) return;
			await flushOpenDocument();
			await rescueUnsaved(workspaceDir);
			started.stopDocument();
		},
		stopAllWatchers,
		// Only now may another process take over as host: the file is at rest.
		deleteSentinel,
		stopThemeWatcher,
		() => registerMainHandlers(null),
		() => started.uninstallWindowGlobal?.(),
		() => started.stopLogging?.(),
	];
	for (const step of steps) {
		try {
			await step();
		} catch (err) {
			log.warn`shutdown step failed: ${String(err)}`;
		}
	}
	running = false;
}

/**
 * Binds the first free candidate port, or throws HostPortInUseError. The
 * event server is given the same request later and finds the port held for it
 * (./nodeServer.ts).
 */
async function bindPort(opts: HostOptions): Promise<{
	server: BoundServer;
	firstPort: number;
	isUserSpecified: boolean;
}> {
	const { port: firstPort, isUserSpecified } = requestedPort(opts);
	const candidates = isUserSpecified
		? [firstPort]
		: Array.from({ length: PORT_FALLBACK_RANGE }, (_, i) => firstPort + i);
	const server = await bindNodeServer(candidates, "127.0.0.1");
	if (!server) throw new HostPortInUseError(candidates);
	return { server, firstPort, isUserSpecified };
}

/** Opens `browserUrl` in the default browser, once per burst of requests. */
function browserOpener(browserUrl: string): () => void {
	let lastOpenAt = 0;
	return () => {
		if (Date.now() - lastOpenAt < OPEN_BROWSER_DEBOUNCE_MS) return;
		lastOpenAt = Date.now();
		openInDefaultApp(browserUrl);
	};
}

/**
 * Starts the Event API on the bound port: the desktop app's event server,
 * with its agent requests going through the same gates (agentRequestHandler)
 * to the main-window stand-in, and its live events to the document.
 */
async function startEventApi(ctx: {
	version: string;
	firstPort: number;
	isUserSpecified: boolean;
	serve: BoundServer["serve"];
	workspaceDir: string | null;
	router: TabRouter;
	mainWindowStandIn: MainWindowStandIn;
	onToolCall: () => void;
	onConnectionChange: (connectedCount: number) => void;
}): Promise<EventServerHandle> {
	const { router, workspaceDir, mainWindowStandIn } = ctx;
	const outcome = await startEventServer({
		requestedPort: ctx.firstPort,
		isUserSpecified: ctx.isUserSpecified,
		appVersion: ctx.version,
		// There is no Setup Wizard copy here; a producer of another version
		// is another MCP server process, which a restart of its agent fixes.
		isWizardCopyCurrent: () => true,
		serve: ctx.serve,
		// Live events go to the document only; tabs see the result as a
		// snapshot and as the event-log entries the document appends.
		onFlush: (updates) => sendToRenderer("pushStatusUpdate", { updates }),
		onEvent: (event) => sendToRenderer("pushEventLog", { events: [event] }),
		onError: (err) => router.broadcast("pushEventApiError", err),
		onConnectionChange: ctx.onConnectionChange,
		onAgentRequest: (ws, sent) => {
			// Every agent connection ends here, so this is where "the first
			// tool call" is seen, whichever MCP server process made it.
			ctx.onToolCall();
			const request = withCanonicalPath(sent, workspaceDir);
			// saveFileAs: the agent's path has to reach the save dialog's
			// stand-in (./platform/dialogs.ts) past two unchanged modules.
			const path = request.params.path;
			if (request.method === "saveFileAs" && typeof path === "string") {
				const requester: DialogRequester = {
					kind: "agent",
					path,
					stillOpen: openRoadmapWatch(),
				};
				void withDialogRequester(requester, () =>
					agentRequestHandler(ws, request, mainWindowStandIn),
				);
				return;
			}
			void agentRequestHandler(ws, request, mainWindowStandIn);
		},
	});
	if (!outcome.ok) throw new HostPortInUseError(outcome.attempted);
	return outcome.handle;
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

	const started: Started = {
		stopLogging: null,
		bound: null,
		uninstallWindowGlobal: null,
		tabs: null,
		eventServer: null,
		stopDocument: null,
		firstTool: null,
	};
	let stopped: Promise<void> | null = null;
	const stop = (): Promise<void> => {
		stopped ??= shutdown(started, workspaceDir);
		return stopped;
	};

	try {
		started.stopLogging = await setupHostLogging(
			opts.log ?? ((line) => process.stderr.write(`${line}\n`)),
		);

		// 1. The port, and the address a browser opens.
		const { server, firstPort, isUserSpecified } = await bindPort(opts);
		started.bound = server;
		const url = `http://127.0.0.1:${server.port}/`;
		const token = loadOrCreateToken(getUserDataDir());
		const browserUrl = `${url}?t=${token}`;
		const openBrowser = browserOpener(browserUrl);
		const startedAt = Date.now();

		// 2. The tabs: the web app and their channel, behind the token.
		started.uninstallWindowGlobal = installWindowGlobal();
		const router = createTabRouter({
			version: opts.version,
			workspaceDir,
		});
		started.tabs = router;
		server.setFront(
			createFrontHandler({
				rules: hostRules(server.port, process.env.ROADRAVEN_ALLOWED_HOSTS),
				token,
				webDir: resolve(opts.webDir),
				onTab: (ws) => router.accept(ws),
			}),
		);

		// 3. The Event API, for the agents' MCP servers.
		started.firstTool = firstToolOpener(
			opts.openBrowserOnFirstTool === true,
			() => router.count(),
			openBrowser,
			startedAt,
		);
		const mainWindowStandIn = createMainWindowStandIn(() => {
			// revealNode's raise. The tabs get the reveal as a view command; a
			// browser tab cannot be raised from outside, only opened.
			if (opts.openBrowser === true && router.count() === 0) openBrowser();
		});
		let connectedCount = 0;
		const eventApiState = (): EventApiState => ({
			status: "listening",
			port: server.port,
			connectedCount,
			errorMessage: null,
		});
		started.eventServer = await startEventApi({
			version: opts.version,
			firstPort,
			isUserSpecified,
			serve: server.serve,
			workspaceDir,
			router,
			mainWindowStandIn,
			onToolCall: () => started.firstTool?.onToolCall(),
			onConnectionChange: (count) => {
				connectedCount = count;
				router.broadcast("pushEventApiState", eventApiState());
			},
		});

		// 4. The document, and the main-process handlers it and the tabs call.
		if (workspaceDir) addWorkspaceRoot(workspaceDir);
		registerMainHandlers(
			createMainHandlers({
				version: opts.version,
				getMainWindow: () => mainWindowStandIn,
				getEventServerHandle: () => started.eventServer,
				getEventApiState: eventApiState,
				fileIsCurrent,
			}),
		);
		started.stopDocument = await startDocumentHost(workspaceDir, opts.bootFile);
		startThemeWatcher((ids) => router.broadcast("pushThemesChanged", { ids }));

		// 5. The sentinel: from here on an MCP server finds this host. It
		// connects to `url` as given, so the token rides along and a server
		// that predates the token (it reads the same field) still gets in. The
		// file therefore holds the secret: private from the start.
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
