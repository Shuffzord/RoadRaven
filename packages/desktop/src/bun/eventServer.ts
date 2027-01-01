import type { Logger } from "@logtape/logtape";
import type { ServerWebSocket } from "bun";
import type {
	IntegrationEvent,
	MismatchRemedy,
} from "../../../../shared/types";
import {
	type CoalescedUpdate,
	EventCoalescer,
	FLUSH_MS_DEFAULT,
} from "./eventCoalescer";
import {
	type AgentRequest,
	type Allowlist,
	classifyEventFrame,
	type EventFrame,
	type HelloFrame,
	parseIncoming,
	resolveEventStatus,
} from "./eventSchema";
import {
	appendEventLine,
	getSidecarPath,
	synthesizeMalformedLine,
} from "./eventsLog";
import { serverLogger } from "./logging";
import { isViewFile } from "./planViewGate";

export { getSidecarPath };

export const DEFAULT_PORT = 47921; // D-01
export const PORT_FALLBACK_RANGE = 10; // scan +0..+9 per D-01

/**
 * The port to ask for (D-02): ROADRAVEN_EVENT_PORT, then settings.json's
 * eventApi.port, then DEFAULT_PORT. `isUserSpecified` is true for the first
 * two: such a port is the only one tried, where the default scans on. An
 * environment value that is not a number is ignored, with a warning in the
 * caller's log. The settings are read only when the environment gives no port.
 */
export function resolveEventPort(
	envRaw: string | undefined,
	settingsPort: () => number | null | undefined,
	logger: Pick<Logger, "warn">,
): { port: number; isUserSpecified: boolean } {
	let configured: number | null = null;
	if (envRaw) {
		const envPort = Number(envRaw);
		if (Number.isNaN(envPort)) {
			logger.warn`ROADRAVEN_EVENT_PORT="${envRaw}" is not a number; ignoring`;
		} else {
			configured = envPort;
		}
	}
	configured ??= settingsPort() ?? null;
	return {
		port: configured ?? DEFAULT_PORT,
		isUserSpecified: configured !== null,
	};
}

type WsData = {
	source?: string;
	version?: string;
	helloAt: number | null;
	connectedAt: number;
	id: string;
	/** Set by browsers only: the web page that opened the connection. */
	origin?: string;
};

// A connection: Bun's whole socket, because that is what agentRequestHandler
// asks for. Only `data`, `close` (here) and `send` (there) are used, which is
// all the browser-mode host's socket has (src/host/nodeServer.ts ServeSocket) —
// the one part of `serve` that the types below do not check.
type EventSocket = ServerWebSocket<WsData>;

/** The part of `Bun.serve`'s options that startEventServer passes. */
interface EventServeOptions {
	hostname: string;
	port: number;
	error(err: Error): Response;
	fetch(
		req: Request,
		srv: { upgrade(req: Request, options: { data: WsData }): boolean },
	): Response | undefined;
	websocket: {
		open(ws: EventSocket): void;
		message(ws: EventSocket, raw: string | Buffer): Promise<void>;
		close(ws: EventSocket): void;
		drain(): void;
	};
}

/** The part of the server `Bun.serve` returns that this module uses. */
interface EventServeServer {
	port: number | undefined;
	stop(force?: boolean): Promise<void>;
}

/**
 * `Bun.serve` as startEventServer calls it. Bun's own function and the
 * browser-mode host's (src/host/nodeServer.ts) are both checked against this: an
 * option, an `srv` member or a server member that is not listed here does not
 * compile in this file, and one that is listed has to exist in both.
 */
type EventServe = (options: EventServeOptions) => EventServeServer;

export interface EventServerHandle {
	port: number;
	server: EventServeServer;
	stop(): Promise<void>;
	setAllowlist(
		nodeIds: string[],
		statusIds: string[],
		statusAliases?: Record<string, string>,
	): void;
	setSidecarPath(path: string | null): void; // null = no file open (I-10 / D-12)
}

export interface StartOptions {
	requestedPort: number;
	isUserSpecified: boolean; // user override (env/settings) vs default 47921
	// v0.8: the app's own version, compared against each producer's hello-frame
	// version so an MCP server installed independently of the app (npm package,
	// Claude Code plugin) that has drifted out of sync can be flagged.
	appVersion: string;
	// v0.8: whether the Setup Wizard's copy of the MCP server exists and
	// matches the app's bundled server. Consulted on each version mismatch to
	// pick the remedy shown to the user (see mismatchRemedy).
	isWizardCopyCurrent: () => boolean;
	onFlush: (updates: CoalescedUpdate[]) => void;
	onEvent: (event: IntegrationEvent) => void; // for pushEventLog streaming to renderer
	onError: (err: {
		type:
			| "malformed"
			| "unknown_node"
			| "invalid_status"
			| "disconnect"
			| "version_mismatch";
		source: string;
		detail?: string;
	}) => void;
	onConnectionChange: (connectedCount: number) => void;
	/**
	 * Phase 6 D-15 / PLUG-AGENT-TRANSPORT-01: agent request handler.
	 * Routes inbound `type:'request'` frames BEFORE the EventCoalescer
	 * (RESEARCH §Debounce-Bypass — agent reads/writes never enter the 100ms
	 * event-batching path). The handler module body lands in Plan 06-03;
	 * Plan 06-02 wires the callback through with a placeholder that responds
	 * with `internal_error` so transport is reachable end-to-end.
	 */
	onAgentRequest: (ws: ServerWebSocket<WsData>, request: AgentRequest) => void;
	/**
	 * The server factory, `Bun.serve` when omitted. The browser-mode host
	 * (src/host) runs on plain Node and passes one built on node:http.
	 */
	serve?: EventServe;
}

type Version = {
	major: number;
	minor: number;
	patch: number;
	prerelease?: string;
};

/** Parse `<major>.<minor>[.<patch>][-<prerelease>]` off a version string, or null if it doesn't match. */
function parseVersion(version: string): Version | null {
	const match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/.exec(version);
	if (!match) return null;
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3] ?? 0),
		prerelease: match[4],
	};
}

/** The first version field (most significant first) where a and b differ, if any. */
function firstDifference(a: Version, b: Version): keyof Version | undefined {
	return (["major", "minor", "patch", "prerelease"] as const).find(
		(k) => a[k] !== b[k],
	);
}

function isEaddrinuse(err: unknown): boolean {
	return (
		!!err &&
		typeof err === "object" &&
		(err as NodeJS.ErrnoException).code === "EADDRINUSE"
	);
}

/**
 * Handles a hello frame: records source/version on the connection, then
 * (v0.8) compares the producer's full version against the app's own version,
 * firing a version_mismatch error when they diverge (v0.8.9: patch and
 * prerelease included — the plugin pins an exact server version). Missing or
 * unparseable producer versions are logged only — no toast, since there's
 * nothing to compare.
 */
function handleHelloFrame(
	ws: ServerWebSocket<WsData>,
	frame: HelloFrame,
	opts: StartOptions,
): void {
	ws.data.source = frame.source;
	ws.data.version = frame.version;
	ws.data.helloAt = Date.now();
	serverLogger.info`Hello frame from source=${frame.source} version=${frame.version ?? "unset"} install=${frame.install ?? "unset"}`;

	const producerVersion = frame.version ? parseVersion(frame.version) : null;
	if (!producerVersion) {
		serverLogger.warn`Hello frame from source=${frame.source} has a missing or unparseable version: ${frame.version ?? "unset"}`;
		return;
	}

	const appVersion = parseVersion(opts.appVersion);
	if (appVersion && firstDifference(producerVersion, appVersion)) {
		const remedy = mismatchRemedy(
			producerVersion,
			appVersion,
			frame.install,
			opts.isWizardCopyCurrent(),
		);
		serverLogger.warn`Version mismatch: source=${frame.source} producerVersion=${frame.version} appVersion=${opts.appVersion} remedy=${remedy}`;
		opts.onError({
			type: "version_mismatch",
			source: frame.source,
			detail: `${frame.version}|${opts.appVersion}|${remedy}`,
		});
	}
}

/**
 * Decide what the user should do about a version mismatch (v0.8) — the
 * renderer only displays the result. `install` is how the producer says it
 * was installed (absent from servers older than v0.8); `wizardCopyCurrent` is
 * whether the Setup Wizard's copy of the MCP server exists and matches the
 * server bundled with this app (it is refreshed at startup).
 */
export function mismatchRemedy(
	producer: Version,
	app: Version,
	install: HelloFrame["install"],
	wizardCopyCurrent: boolean,
): MismatchRemedy {
	const diff = firstDifference(producer, app);
	// Same numbers, different prerelease: only a release beats its prerelease.
	const producerIsNewer =
		diff === "prerelease"
			? !producer.prerelease
			: diff !== undefined && producer[diff] > app[diff];
	if (producerIsNewer) return "update-app";
	if (install === "plugin") return "update-plugin";
	if (install === "npm") return "update-npm";
	// "local" or absent: most likely the wizard copy, already refreshed on disk.
	return wizardCopyCurrent ? "restart-agent" : "reinstall";
}

/**
 * The toast detail of a refused event: the node id, or for an unknown status
 * `<status>|<id>, <id>, ...` with the ids the roadmap accepts (EventToast).
 */
function errorDetail(frame: EventFrame, validStatusIds?: string[]): string {
	return validStatusIds
		? `${frame.status}|${validStatusIds.join(", ")}`
		: frame.nodeId;
}

/**
 * A browser puts an Origin on every WebSocket handshake and does not hold
 * WebSockets to the same-origin policy, so being bound to 127.0.0.1 keeps no
 * page out: any site the user has open could drive the agent API. Agents'
 * clients send no Origin. The browser-mode host passes its own `serve`, whose
 * front (src/host/httpFront.ts) has applied its own rules, which let its own
 * pages in.
 */
function isFromWebPage(req: Request): boolean {
	return req.headers.get("origin") !== null;
}

export async function startEventServer(
	opts: StartOptions,
): Promise<
	| { ok: true; handle: EventServerHandle }
	| { ok: false; error: "in_use"; attempted: number[] }
> {
	const allowlist: Allowlist = { nodeIds: new Set(), statusIds: new Set() };
	let sidecarPath: string | null = null;
	// A view of plan files: its statuses come from those files only.
	let viewOpen = false;
	const connections = new Set<ServerWebSocket<WsData>>();
	const coalescer = new EventCoalescer(FLUSH_MS_DEFAULT, opts.onFlush);

	const candidates = opts.isUserSpecified
		? [opts.requestedPort]
		: Array.from(
				{ length: PORT_FALLBACK_RANGE },
				(_, i) => opts.requestedPort + i,
			);

	let server: EventServeServer | null = null;
	let boundPort = -1;
	const attempted: number[] = [];

	for (const port of candidates) {
		attempted.push(port);
		try {
			// I-04: SYNCHRONOUS try/catch around Bun.serve catches EADDRINUSE
			// (Bun surfaces bind failures synchronously). The error() handler below
			// is the request-path error catcher — it fires for unhandled exceptions
			// thrown inside fetch / websocket callbacks, NOT for server binding.
			const serve: EventServe = opts.serve ?? Bun.serve;
			server = serve({
				hostname: "127.0.0.1", // D-03 localhost boundary
				port,
				error(err: Error) {
					serverLogger.error`Bun.serve request error on :${port}: ${err.message}`;
					return new Response("internal error", { status: 500 });
				},
				fetch(req, srv) {
					if (!opts.serve && isFromWebPage(req)) {
						return new Response("Forbidden: web pages cannot connect.", {
							status: 403,
						});
					}
					const url = new URL(req.url);
					if (
						url.pathname === "/" &&
						req.method === "GET" &&
						req.headers.get("upgrade") !== "websocket"
					) {
						return Response.json({ service: "roadraven-event-api", ok: true });
					}
					const ok = srv.upgrade(req, {
						data: {
							helloAt: null,
							connectedAt: Date.now(),
							id: crypto.randomUUID(),
							origin: req.headers.get("origin") ?? undefined,
						} satisfies WsData,
					});
					if (ok) return;
					return new Response("Upgrade required", { status: 426 });
				},
				websocket: {
					open(ws) {
						connections.add(ws);
						opts.onConnectionChange(connections.size);
						serverLogger.info`WS connection opened id=${ws.data.id}`;
					},
					async message(ws, raw) {
						const text =
							typeof raw === "string"
								? raw
								: new TextDecoder().decode(raw as unknown as ArrayBuffer);
						const parseResult = parseIncoming(text);

						if (!parseResult.ok) {
							// Malformed — synthesize log line, fire error, do NOT close connection
							const source = ws.data.source ?? "unknown";
							const line = synthesizeMalformedLine(text, source);
							if (sidecarPath) {
								await appendEventLine(sidecarPath, line);
							}
							opts.onEvent({
								nodeId: line.nodeId,
								status: line.status,
								source,
								timestamp: line.t,
								_error: "malformed",
								meta: line.meta,
							});
							opts.onError({
								type: "malformed",
								source,
								detail: text.slice(0, 120),
							});
							return;
						}

						const frame = parseResult.frame;

						if ("type" in frame && frame.type === "hello") {
							handleHelloFrame(ws, frame, opts);
							return;
						}

						// Phase 6 PLUG-AGENT-TRANSPORT-01 — agent request frames
						// bypass the coalescer (RESEARCH §Debounce-Bypass).
						if ("type" in frame && frame.type === "request") {
							opts.onAgentRequest(ws, frame as AgentRequest);
							return;
						}

						if (viewOpen) {
							serverLogger.warn`Status event ignored: the open roadmap is a view of plan files`;
							return;
						}

						// Event frame: source from frame field, ws.data (hello), or "unknown"
						// A category name becomes the status it stands for before the
						// event is classified, logged, shown or applied.
						const sent = frame as EventFrame;
						const eventFrame = {
							...sent,
							status: resolveEventStatus(sent.status, allowlist),
						};
						const source = eventFrame.source ?? ws.data.source ?? "unknown";
						const t = new Date().toISOString();
						const classification = classifyEventFrame(eventFrame, allowlist);

						const logLine = {
							t,
							nodeId: eventFrame.nodeId,
							status: eventFrame.status,
							source,
							meta: eventFrame.meta,
							_error: classification.ok ? undefined : classification.error,
						};

						// RESEARCH §3.3: append to log BEFORE coalescer.enqueue
						if (sidecarPath) {
							await appendEventLine(sidecarPath, logLine);
						}

						// Push event to drawer hydrate stream regardless of _error
						opts.onEvent({
							nodeId: eventFrame.nodeId,
							status: eventFrame.status,
							source,
							meta: eventFrame.meta,
							timestamp: t,
							_error: classification.ok ? undefined : classification.error,
						});

						if (!classification.ok) {
							opts.onError({
								type: classification.error,
								source,
								detail: errorDetail(eventFrame, classification.validStatusIds),
							});
							return;
						}

						// Happy path: enqueue into coalescer
						coalescer.enqueue({
							nodeId: eventFrame.nodeId,
							status: eventFrame.status,
							meta: eventFrame.meta,
							source,
							lastEventAt: new Date(t).getTime(),
						});
					},
					close(ws) {
						const source = ws.data.source ?? "unknown";
						connections.delete(ws);
						opts.onConnectionChange(connections.size);
						opts.onError({ type: "disconnect", source });
						serverLogger.info`WS connection closed source=${source}`;
					},
					drain() {
						/* backpressure — noop v1 */
					},
				},
			});
			boundPort = server.port ?? port; // Use server.port (actual OS-assigned when port=0); fallback to requested port
			serverLogger.info`Event server bound on :${boundPort}`;
			break;
		} catch (err) {
			if (isEaddrinuse(err)) {
				serverLogger.info`Port ${port} in use, trying next`;
				continue;
			}
			throw err;
		}
	}

	if (server === null) {
		return { ok: false, error: "in_use", attempted };
	}

	// Capture server in a const for use in the handle closure (TypeScript narrowing)
	const boundServer = server;

	const handle: EventServerHandle = {
		port: boundPort,
		server: boundServer,
		async stop() {
			// Broadcast 1001 Going Away per RESEARCH §1.2
			for (const ws of connections) {
				try {
					ws.close(1001, "Going Away");
				} catch {
					// ignore individual close errors
				}
			}
			coalescer.flushNow(); // RESEARCH Pitfall 4 — drain before stop
			// Graceful with 500ms timeout then force
			const gracefulStop = boundServer.stop();
			const timeout = new Promise<void>((resolve) => setTimeout(resolve, 500));
			await Promise.race([gracefulStop, timeout]);
			await boundServer.stop(true);
			serverLogger.info`Event server stopped`;
		},
		setAllowlist(nodeIds, statusIds, statusAliases = {}) {
			allowlist.nodeIds = new Set(nodeIds);
			allowlist.statusIds = new Set(statusIds);
			allowlist.statusAliases = new Map(Object.entries(statusAliases));
		},
		setSidecarPath(path) {
			viewOpen =
				path !== null && isViewFile(path.replace(/\.events\.jsonl$/, ""));
			sidecarPath = viewOpen ? null : path;
		},
	};

	return { ok: true, handle };
}
