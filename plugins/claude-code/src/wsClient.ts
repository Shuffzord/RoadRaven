import { ensureHost, offerBrowser } from "./embeddedHost";
import type { InstallKind } from "./installKind";
import { readSentinel } from "./sentinel";

export const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 16000, 30000];
const RECONNECT_CAP_MS = 30000;
const JITTER_MAX_MS = 200;

export interface WsClientOptions {
	source: string;
	version: string;
	// v0.8: how this server was installed (see installKind.ts). Left out of
	// the hello frame when unset — the app treats it as optional.
	install?: InstallKind;
}

export interface OutgoingEvent {
	nodeId: string;
	status: string;
	meta?: Record<string, unknown>;
}

export interface WsClient {
	send(event: OutgoingEvent): Promise<void>;
	/**
	 * Phase 6 D-15: bidirectional request/response. Correlates by id, rejects
	 * after 30s with "timed out", rejects on socket close with
	 * "WebSocket disconnected during request".
	 */
	request<T = unknown>(
		method: string,
		params: Record<string, unknown>,
	): Promise<T>;
	isConnected(): boolean;
	close(): Promise<void>;
}

interface PendingRequest {
	resolve: (value: unknown) => void;
	reject: (reason: unknown) => void;
	timer: ReturnType<typeof setTimeout>;
}

export function createWsClient(opts: WsClientOptions): WsClient {
	let ws: WebSocket | null = null;
	let connected = false;
	let stopped = false;
	let attempt = 0;
	// Phase 6 D-15: in-flight request map. Closure-scoped per client instance —
	// different createWsClient() callers do not share pending state.
	const pending = new Map<string, PendingRequest>();
	// The connection attempt in flight, if any (see connect()).
	let connecting: Promise<boolean> | null = null;

	function getDelay(): number {
		const idx = Math.min(attempt, RECONNECT_DELAYS_MS.length - 1);
		const base = RECONNECT_DELAYS_MS[idx];
		const jitter = Math.random() * JITTER_MAX_MS;
		return base + jitter;
	}

	async function connectOnce(afterTakeover = false): Promise<boolean> {
		// One quick look, so that a cold start does not wait for a sentinel
		// nobody is writing. With nothing running, browser mode starts the host
		// in this process or waits for the process that is starting it
		// (embeddedHost.ts), which is also how a surviving server takes over
		// from a host that died.
		let sentinel = await readSentinel({ maxAttempts: 1 });
		if (!sentinel.ok && (await ensureHost()) !== "unavailable") {
			sentinel = await readSentinel();
		}
		if (!sentinel.ok) return false;

		return new Promise<boolean>((resolve) => {
			const socket = new WebSocket(sentinel.url);

			socket.addEventListener("open", () => {
				ws = socket;
				connected = true;
				attempt = 0;
				// hello frame: type="hello", source, version (D-27 RESEARCH §1.5),
				// install (v0.8 — lets the app pick the version-mismatch remedy)
				socket.send(
					JSON.stringify({
						type: "hello",
						source: opts.source,
						version: opts.version,
						install: opts.install,
					}),
				);
				resolve(true);
			});

			socket.addEventListener("error", () => {
				if (connected || afterTakeover) {
					resolve(false);
					return;
				}
				// The sentinel named a live pid, yet nothing took the connection:
				// it may be a leftover (kill -9, the pid since reused). ensureHost
				// probes the port and starts the host here when nobody answers;
				// then this attempt goes on to that host, so the call that is
				// waiting for a connection does not fail.
				ensureHost().then(
					(outcome) => resolve(outcome === "host" ? connectOnce(true) : false),
					() => resolve(false),
				);
			});

			// Phase 6 D-15: persistent message listener — correlates response
			// frames by id, decorates Error with code/hint/data from msg.error,
			// silently ignores everything else (this client doesn't subscribe
			// to inbound events).
			socket.addEventListener("message", (evt) => {
				try {
					const msg = JSON.parse(
						(evt as MessageEvent).data as string,
					) as Record<string, unknown>;
					if (
						msg.type === "response" &&
						typeof msg.id === "string" &&
						pending.has(msg.id)
					) {
						const entry = pending.get(msg.id);
						if (!entry) return;
						clearTimeout(entry.timer);
						pending.delete(msg.id);
						if (msg.error) {
							const errPayload = msg.error as {
								code?: string;
								message?: string;
								hint?: string;
								data?: unknown;
							};
							const err = Object.assign(
								new Error(errPayload.message ?? "Unknown error"),
								{
									code: errPayload.code,
									hint: errPayload.hint,
									data: errPayload.data,
								},
							);
							entry.reject(err);
						} else {
							entry.resolve(msg.result);
						}
					}
					// non-response messages: silently ignore
				} catch {
					// non-JSON or malformed message — ignore
				}
			});

			socket.addEventListener("close", () => {
				connected = false;
				ws = null;
				connecting = null;
				// Phase 6 D-15: reject all in-flight requests on disconnect.
				// Iterating BEFORE scheduleReconnect so a race with the next
				// connectOnce never sees a pre-disconnect entry.
				for (const [, entry] of pending) {
					clearTimeout(entry.timer);
					entry.reject(new Error("WebSocket disconnected during request"));
				}
				pending.clear();
				if (!stopped) {
					scheduleReconnect();
				}
			});
		});
	}

	// One attempt at a time: the connect loop and a request that arrives while
	// disconnected share it.
	function connect(): Promise<boolean> {
		if (connected) return Promise.resolve(true);
		connecting ??= connectOnce().finally(() => {
			connecting = null;
		});
		return connecting;
	}

	function scheduleReconnect(): void {
		if (stopped) return;
		const delay = getDelay();
		attempt++;
		setTimeout(() => {
			void connectLoop();
		}, delay);
	}

	async function connectLoop(): Promise<void> {
		while (!stopped) {
			const ok = await connect();
			if (ok) return;
			// connectOnce failed before connection (sentinel missing or error before open);
			// schedule retry and stop this loop iteration (scheduleReconnect re-enters)
			if (!stopped) {
				const delay = getDelay();
				attempt++;
				await new Promise((r) => setTimeout(r, delay));
			}
		}
	}

	// Kick initial connection in background
	void connectLoop();

	return {
		async send(event: OutgoingEvent): Promise<void> {
			if (!connected || ws === null) {
				throw new Error("Not connected to RoadRaven Event API.");
			}
			ws.send(JSON.stringify({ ...event, source: opts.source }));
		},
		async request<T = unknown>(
			method: string,
			params: Record<string, unknown>,
		): Promise<T> {
			// A call that arrives before the connection is up (a cold start, a
			// host taking over) waits for one attempt instead of failing.
			if (!connected && !stopped) await connect();
			return new Promise<T>((resolve, reject) => {
				if (!connected || ws === null) {
					reject(new Error("Not connected to RoadRaven Event API."));
					return;
				}
				const id = crypto.randomUUID();
				const timer = setTimeout(() => {
					pending.delete(id);
					reject(new Error(`Agent request timed out: ${method}`));
				}, 30_000);
				pending.set(id, {
					resolve: resolve as (v: unknown) => void,
					reject,
					timer,
				});
				ws.send(JSON.stringify({ type: "request", id, method, params }));
				offerBrowser();
			});
		},
		isConnected(): boolean {
			return connected;
		},
		async close(): Promise<void> {
			stopped = true;
			if (ws !== null) {
				try {
					ws.close(1000, "client closing");
				} catch {
					/* ignore */
				}
			}
		},
	};
}
