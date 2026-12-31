// The tab's end of the WebSocket to the RoadRaven host (browser mode): one
// socket, JSON frames of shared/browserProtocol.ts, requests in both
// directions matched to their responses by id, and a reconnect loop.
//
// A request made while the socket is down waits in a queue and goes out after
// the next handshake, so a host restart (a new agent session) looks like a
// slow call, not an error. A request that was already on the wire when the
// socket closed is rejected: the host may or may not have run it.

import { getLogger } from "@logtape/logtape";
import type { BrowserFrame } from "../../../../../shared/browserProtocol";

const log = getLogger(["webview", "browser", "link"]);

/** The part of a WebSocket the link uses (tests hand in a fake). */
export interface SocketLike {
	send(data: string): void;
	close(): void;
	onopen: (() => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	onclose: (() => void) | null;
}

export interface LinkState {
	status: "connecting" | "open" | "reconnecting";
	/** The host answers HTTP but will not take this tab's socket: its key is
	 *  wrong, so waiting will not help. */
	refused: boolean;
}

export interface RequestOptions {
	/** Reject at once when the socket is down, instead of waiting for it. */
	queue?: boolean;
	/** Milliseconds before the request is given up; null waits for ever (a
	 *  call that sits behind a dialog the user has open). */
	timeoutMs?: number | null;
}

type Send = (method: string, params: unknown) => Promise<unknown>;
type Handler = (params: never) => unknown;

/** Handlers by name, as Electroview.defineRPC takes them. */
export interface HandlerTable {
	requests?: Record<string, Handler>;
	messages?: Record<string, Handler>;
}

export interface HostLinkOptions {
	createSocket?: (url: string) => SocketLike;
	/** Whether the host answers plain HTTP (see LinkState.refused). */
	probe?: () => Promise<boolean>;
	backoffMs?: readonly number[];
}

interface Pending {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout> | null;
	/** Null once written to a socket. */
	queued: string | null;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_BACKOFF_MS = [250, 500, 1000, 2000, 5000] as const;
// A closed tab's log lines and settings calls must not pile up without bound.
const MAX_QUEUED = 500;
const MAX_EARLY_MESSAGES = 100;

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The host answered a request with an error. Unlike a lost connection or
 *  an answer that never came, asking again the same way gets the same error. */
export class HostError extends Error {
	/** Names a refusal the tab acts on (browserProtocol.ts UNSAVED_WORK). */
	readonly code: string | undefined;

	constructor(message: string, code?: string) {
		super(message);
		this.code = code;
	}
}

export class HostLink {
	private readonly createSocket: (url: string) => SocketLike;
	private readonly probe: (() => Promise<boolean>) | undefined;
	private readonly backoffMs: readonly number[];
	private url: string | null = null;
	private socket: SocketLike | null = null;
	private state: LinkState = { status: "connecting", refused: false };
	private attempt = 0;
	private nextId = 1;
	private closed = false;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private readonly pending = new Map<string, Pending>();
	private readonly listeners = new Set<(state: LinkState) => void>();
	private readonly own: Required<HandlerTable> = { requests: {}, messages: {} };
	private app: HandlerTable | null = null;
	// Messages for the app that arrived before its handlers were attached
	// (rpc.ts loads with the app bundle, after the first handshake).
	private early: Array<{ name: string; payload: unknown }> = [];
	private handshake: ((send: Send) => Promise<void>) | null = null;
	private firstOpen: (() => void) | null = null;
	private readonly opened = new Promise<void>((resolve) => {
		this.firstOpen = resolve;
	});

	constructor(options: HostLinkOptions = {}) {
		this.createSocket =
			options.createSocket ?? ((url) => new WebSocket(url) as SocketLike);
		this.probe = options.probe;
		this.backoffMs = options.backoffMs ?? DEFAULT_BACKOFF_MS;
	}

	/** The first exchange on every new socket, before queued requests go out. */
	setHandshake(handshake: (send: Send) => Promise<void>): void {
		this.handshake = handshake;
	}

	/** Browser-only handlers; they win over the app's table. */
	onRequest(method: string, handler: Handler): void {
		this.own.requests[method] = handler;
	}

	onMessage(name: string, handler: Handler): void {
		this.own.messages[name] = handler;
	}

	/** The renderer's own handlers (rpc.ts), once the app bundle has loaded. */
	attachApp(table: HandlerTable): void {
		this.app = table;
		const early = this.early;
		this.early = [];
		for (const { name, payload } of early) this.deliver(name, payload);
	}

	onState(listener: (state: LinkState) => void): () => void {
		this.listeners.add(listener);
		listener(this.state);
		return () => {
			this.listeners.delete(listener);
		};
	}

	isOpen(): boolean {
		return this.state.status === "open";
	}

	/** Resolves after the first successful handshake. */
	whenOpen(): Promise<void> {
		return this.opened;
	}

	connect(url: string): void {
		this.url = url;
		this.closed = false;
		this.open();
	}

	/** Stop for good (tests, page teardown). */
	close(): void {
		this.closed = true;
		if (this.retryTimer) clearTimeout(this.retryTimer);
		this.socket?.close();
	}

	request(
		method: string,
		params: unknown,
		options: RequestOptions = {},
	): Promise<unknown> {
		if (!this.isOpen() && options.queue === false) {
			return Promise.reject(new Error("Not connected to RoadRaven"));
		}
		if (!this.isOpen() && this.queuedCount() >= MAX_QUEUED) {
			return Promise.reject(new Error("Too many calls waiting for RoadRaven"));
		}
		return this.issue(method, params, options.timeoutMs, !this.isOpen());
	}

	/** One-way message to the host. Dropped when the socket is down. */
	send(name: string, payload: unknown): void {
		if (this.isOpen()) this.write({ type: "message", name, payload });
	}

	private queuedCount(): number {
		let count = 0;
		for (const entry of this.pending.values()) if (entry.queued) count++;
		return count;
	}

	private issue(
		method: string,
		params: unknown,
		timeoutMs: number | null | undefined,
		queue: boolean,
	): Promise<unknown> {
		const id = `t${this.nextId++}`;
		const frame = JSON.stringify({
			type: "request",
			id,
			method,
			params,
		} satisfies BrowserFrame);
		return new Promise((resolve, reject) => {
			const limit = timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : timeoutMs;
			const timer =
				limit === null
					? null
					: setTimeout(() => {
							this.pending.delete(id);
							reject(new Error(`RoadRaven did not answer ${method} in time`));
						}, limit);
			this.pending.set(id, {
				resolve,
				reject,
				timer,
				queued: queue ? frame : null,
			});
			if (!queue) this.socket?.send(frame);
		});
	}

	private settle(id: string): Pending | undefined {
		const entry = this.pending.get(id);
		if (!entry) return undefined;
		this.pending.delete(id);
		if (entry.timer) clearTimeout(entry.timer);
		return entry;
	}

	private write(frame: BrowserFrame): void {
		this.socket?.send(JSON.stringify(frame));
	}

	private setState(next: Partial<LinkState>): void {
		this.state = { ...this.state, ...next };
		for (const listener of this.listeners) listener(this.state);
	}

	private open(): void {
		if (!this.url || this.closed) return;
		const socket = this.createSocket(this.url);
		this.socket = socket;
		let live = false;
		socket.onopen = () => {
			void this.greet(socket).then((ok) => {
				live = ok;
			});
		};
		socket.onmessage = (event) => {
			if (this.socket === socket) this.receive(event.data);
		};
		socket.onclose = () => {
			if (this.socket !== socket) return;
			this.socket = null;
			this.lost(live);
		};
	}

	/** Handshake on a fresh socket, then release what waited for it. */
	private async greet(socket: SocketLike): Promise<boolean> {
		try {
			await this.handshake?.((method, params) =>
				this.issue(method, params, undefined, false),
			);
		} catch (error) {
			log.warn`Handshake with the host failed: ${errorMessage(error)}`;
			if (this.socket === socket) socket.close();
			return false;
		}
		if (this.socket !== socket) return false;
		this.attempt = 0;
		this.setState({ status: "open", refused: false });
		for (const entry of this.pending.values()) {
			if (entry.queued === null) continue;
			socket.send(entry.queued);
			entry.queued = null;
		}
		this.firstOpen?.();
		return true;
	}

	private lost(wasLive: boolean): void {
		for (const [id, entry] of [...this.pending]) {
			if (entry.queued !== null) continue;
			this.settle(id)?.reject(new Error("Connection to RoadRaven lost"));
		}
		if (this.closed) return;
		this.setState({ status: "reconnecting" });
		if (!wasLive) this.checkRefused();
		const step = Math.min(this.attempt, this.backoffMs.length - 1);
		this.attempt++;
		this.retryTimer = setTimeout(() => this.open(), this.backoffMs[step]);
	}

	private checkRefused(): void {
		this.probe?.()
			.then((answers) => {
				if (answers && !this.isOpen()) this.setState({ refused: true });
			})
			.catch(() => {
				// The host is not there at all; the retry loop covers it.
			});
	}

	private receive(data: unknown): void {
		let frame: BrowserFrame;
		try {
			frame = JSON.parse(String(data)) as BrowserFrame;
		} catch {
			log.warn`Dropped a frame from the host that is not JSON`;
			return;
		}
		if (frame.type === "response") {
			const entry = this.settle(frame.id);
			if (frame.error) {
				entry?.reject(new HostError(frame.error.message, frame.error.code));
			} else entry?.resolve(frame.result);
		} else if (frame.type === "request") {
			void this.answer(frame.id, frame.method, frame.params);
		} else if (frame.type === "message") {
			this.deliver(frame.name, frame.payload);
		}
	}

	private async answer(
		id: string,
		method: string,
		params: unknown,
	): Promise<void> {
		const handler = this.own.requests[method] ?? this.app?.requests?.[method];
		try {
			if (!handler) throw new Error(`This tab has no handler for ${method}`);
			const result = await handler(params as never);
			this.write({ type: "response", id, result });
		} catch (error) {
			this.write({
				type: "response",
				id,
				error: { message: errorMessage(error) },
			});
		}
	}

	private deliver(name: string, payload: unknown): void {
		const handler = this.own.messages[name] ?? this.app?.messages?.[name];
		if (handler) {
			try {
				handler(payload as never);
			} catch (error) {
				log.error`Handler for ${name} threw: ${errorMessage(error)}`;
			}
		} else if (!this.app && this.early.length < MAX_EARLY_MESSAGES) {
			this.early.push({ name, payload });
		}
	}
}

let shared: HostLink | null = null;

/** The one link of this tab. */
export function hostLink(): HostLink {
	if (!shared) {
		shared = new HostLink({
			// Static files need no key, so an answer here with the socket still
			// refused means the key is what the host rejects.
			probe: () =>
				fetch(new URL("./", window.location.href), { cache: "no-store" }).then(
					(response) => response.ok,
				),
		});
	}
	return shared;
}
