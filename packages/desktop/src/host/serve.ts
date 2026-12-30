// The part of `Bun.serve` that src/bun/eventServer.ts uses, on node:http and
// the `ws` package, so the same event server runs in the browser-mode host on
// plain Node: fetch(req, srv) with srv.upgrade(req, { data }), the websocket
// open / message / close callbacks, server.port and server.stop(force).
//
// Two things differ from Bun and are handled here rather than in the event
// server:
//
//   - Bun.serve throws synchronously when the port is taken, and the event
//     server's port scan relies on that. Node binds asynchronously, so the
//     host binds first (bindNodeServer walks the same candidate ports) and
//     hands the event server a `serve` that answers EADDRINUSE for every port
//     but the one it holds.
//   - The host serves more than the Event API from this port (the web app,
//     the tabs' /rpc channel) and checks every request first. That is the
//     `front` handler: it answers, takes the WebSocket, or passes the request
//     on to the Bun-style handlers.

import {
	createServer,
	type Server as HttpServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import { type RawData, type WebSocket, WebSocketServer } from "ws";

/** Same limit as Bun's default maxPayloadLength. */
const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;

/**
 * A connection, with what the event server and the agent handler do with
 * one. They type it as Bun's whole ServerWebSocket, which this is not: see
 * `websocket` in ServeOptions.
 */
export interface ServeSocket<T> {
	data: T;
	send(data: string): void;
	close(code?: number, reason?: string): void;
}

interface ServeUpgrader<T> {
	upgrade(req: Request, options: { data: T }): boolean;
}

export interface ServeOptions<T> {
	hostname?: string;
	port: number;
	error?: (err: Error) => Response;
	fetch: (
		req: Request,
		srv: ServeUpgrader<T>,
	) => Response | undefined | Promise<Response | undefined>;
	// Method syntax on purpose, unlike `fetch` above: TypeScript compares the
	// parameters of a method loosely, and that is what lets the event server's
	// callbacks, written for Bun's socket, be given a ServeSocket. So tsc does
	// NOT report a socket member used there that ServeSocket lacks. It can once
	// src/bun/agentRequestHandler.ts asks for the members it uses instead of
	// the whole socket; then these become properties like `fetch`.
	websocket: {
		open?(ws: ServeSocket<T>): void;
		message(ws: ServeSocket<T>, raw: string | Buffer): void | Promise<void>;
		close?(ws: ServeSocket<T>, code: number, reason: string): void;
	};
}

export interface ServeServer {
	port: number;
	stop(force?: boolean): Promise<void>;
}

/** What the host's own checks decided about a request. */
export type FrontDecision =
	| { kind: "respond"; response: Response }
	/** A WebSocket the host keeps for itself (a tab's /rpc channel). */
	| { kind: "socket"; accept: (ws: WebSocket) => void }
	/** Not the host's: the Bun-style handlers get it. */
	| { kind: "next" };

export type FrontHandler = (
	req: Request,
	isUpgrade: boolean,
) => FrontDecision | Promise<FrontDecision>;

export interface BoundServer {
	/** The port the OS bound (differs from the candidate only for port 0). */
	port: number;
	/** The `serve` to hand to startEventServer. */
	serve: <T>(options: ServeOptions<T>) => ServeServer;
	setFront(front: FrontHandler): void;
	/** Closes the listener when no `serve` call ever took it over. */
	close(): Promise<void>;
}

/**
 * A request line or header set that `Request` cannot hold: an absolute-form
 * target, userinfo in Host, a method the Fetch standard forbids (TRACE).
 * Only a raw local client can send these; it gets a 400, not a 500.
 */
function badRequest(): Response {
	return new Response("bad request", {
		status: 400,
		headers: { "content-type": "text/plain; charset=utf-8" },
	});
}

function requestOrNull(req: IncomingMessage): Request | null {
	try {
		return toRequest(req);
	} catch {
		return null;
	}
}

function toRequest(req: IncomingMessage): Request {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) {
		if (Array.isArray(value)) {
			for (const v of value) headers.append(name, v);
		} else if (value !== undefined) {
			headers.set(name, value);
		}
	}
	// The URL's authority is the Host header, as in Bun. A missing header gets
	// a placeholder: the host's own Host check reads the header, not the URL.
	const authority = req.headers.host ?? "invalid.invalid";
	return new Request(`http://${authority}${req.url ?? "/"}`, {
		method: req.method,
		headers,
	});
}

async function writeResponse(
	res: ServerResponse,
	response: Response,
	method: string | undefined,
): Promise<void> {
	const body = Buffer.from(await response.arrayBuffer());
	const headers: Record<string, string> = {};
	response.headers.forEach((value, name) => {
		headers[name] = value;
	});
	headers["content-length"] = String(body.byteLength);
	res.writeHead(response.status, headers);
	res.end(method === "HEAD" ? undefined : body);
}

/** Refuses a WebSocket handshake with a plain HTTP response on the raw socket. */
async function refuseUpgrade(
	socket: Duplex,
	response: Response,
): Promise<void> {
	const body = Buffer.from(await response.arrayBuffer());
	const head = [
		`HTTP/1.1 ${response.status} ${response.statusText || "Error"}`,
		"Connection: close",
		`Content-Type: ${response.headers.get("content-type") ?? "text/plain; charset=utf-8"}`,
		`Content-Length: ${body.byteLength}`,
		"",
		"",
	].join("\r\n");
	socket.end(Buffer.concat([Buffer.from(head), body]));
}

function listen(
	server: HttpServer,
	port: number,
	hostname: string,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const onError = (err: Error) => {
			server.off("listening", onListening);
			reject(err);
		};
		const onListening = () => {
			server.off("error", onError);
			resolve();
		};
		server.once("error", onError);
		server.once("listening", onListening);
		server.listen(port, hostname);
	});
}

function inUse(port: number): NodeJS.ErrnoException {
	return Object.assign(new Error(`listen EADDRINUSE: port ${port}`), {
		code: "EADDRINUSE",
	});
}

/**
 * Binds the first free port of `candidates` on `hostname` and returns the
 * listener, or null when every candidate is taken. Any other bind error
 * (EACCES, ...) is thrown.
 */
export async function bindNodeServer(
	candidates: number[],
	hostname: string,
): Promise<BoundServer | null> {
	const server = createServer();
	let candidate: number | null = null;
	for (const port of candidates) {
		try {
			await listen(server, port, hostname);
			candidate = port;
			break;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
		}
	}
	if (candidate === null) return null;

	const address = server.address();
	const boundPort =
		address && typeof address === "object" ? address.port : candidate;
	const wss = new WebSocketServer({
		noServer: true,
		maxPayload: MAX_PAYLOAD_BYTES,
	});
	let front: FrontHandler = () => ({ kind: "next" });
	// Set by serve(); until then the port is held but nothing is served.
	let handlers: ServeOptions<unknown> | null = null;
	let closed: Promise<void> | null = null;

	const errorResponse = (err: unknown): Response => {
		const error = err instanceof Error ? err : new Error(String(err));
		return (
			handlers?.error?.(error) ??
			new Response("internal error", { status: 500 })
		);
	};

	const adopt = (ws: WebSocket, data: unknown): void => {
		const active = handlers;
		if (!active) {
			ws.close(1011);
			return;
		}
		const socket: ServeSocket<unknown> = {
			data,
			send: (payload) => ws.send(payload),
			close: (code, reason) => ws.close(code, reason),
		};
		ws.on("message", (raw: RawData, isBinary: boolean) => {
			const payload = isBinary
				? Buffer.isBuffer(raw)
					? raw
					: Buffer.from(raw as ArrayBuffer)
				: raw.toString();
			// A rejected handler must not become an unhandled rejection: that
			// would take the whole MCP server process down.
			Promise.resolve()
				.then(() => active.websocket.message(socket, payload))
				.catch(errorResponse);
		});
		ws.on("close", (code: number, reason: Buffer) => {
			active.websocket.close?.(socket, code, reason.toString());
		});
		// A protocol error closes the socket; "close" follows and reports it.
		ws.on("error", errorResponse);
		active.websocket.open?.(socket);
	};

	server.on("request", (req, res) => {
		void (async () => {
			const request = requestOrNull(req);
			if (!request) {
				await writeResponse(res, badRequest(), req.method);
				return;
			}
			let response: Response;
			try {
				const decision = await front(request, false);
				if (decision.kind === "respond") {
					response = decision.response;
				} else if (decision.kind === "next" && handlers) {
					response =
						(await handlers.fetch(request, { upgrade: () => false })) ??
						new Response("not found", { status: 404 });
				} else {
					response = new Response("not ready", { status: 503 });
				}
			} catch (err) {
				response = errorResponse(err);
			}
			await writeResponse(res, response, req.method);
		})().catch(() => {
			res.destroy();
		});
	});

	server.on("upgrade", (req, socket, head) => {
		// The peer may vanish mid-handshake; without a listener that is an
		// uncaught 'error' event.
		socket.on("error", () => socket.destroy());
		void (async () => {
			const request = requestOrNull(req);
			if (!request) {
				await refuseUpgrade(socket, badRequest());
				return;
			}
			const decision = await front(request, true);
			if (decision.kind === "respond") {
				await refuseUpgrade(socket, decision.response);
				return;
			}
			if (decision.kind === "socket") {
				wss.handleUpgrade(req, socket, head, decision.accept);
				return;
			}
			if (!handlers) {
				await refuseUpgrade(socket, new Response("not ready", { status: 503 }));
				return;
			}
			let upgrade: { data: unknown } | null = null;
			const response = await handlers.fetch(request, {
				upgrade: (_req, options) => {
					upgrade = options;
					return true;
				},
			});
			// `upgrade` is assigned inside the callback above; TypeScript's flow
			// analysis cannot see that.
			const taken = upgrade as { data: unknown } | null;
			if (taken) {
				wss.handleUpgrade(req, socket, head, (ws) => adopt(ws, taken.data));
				return;
			}
			await refuseUpgrade(
				socket,
				response ?? new Response("Upgrade required", { status: 426 }),
			);
		})().catch(() => {
			socket.destroy();
		});
	});

	const stop = (force = false): Promise<void> => {
		if (!closed) {
			closed = new Promise((resolve) => {
				server.close(() => resolve());
			});
		}
		if (force) {
			for (const ws of wss.clients) ws.terminate();
			server.closeAllConnections();
		} else {
			server.closeIdleConnections();
		}
		return closed;
	};

	return {
		port: boundPort,
		serve: <T>(options: ServeOptions<T>): ServeServer => {
			if (options.port !== candidate) throw inUse(options.port);
			handlers = options as unknown as ServeOptions<unknown>;
			return { port: boundPort, stop };
		},
		setFront: (next) => {
			front = next;
		},
		close: () => stop(true),
	};
}
