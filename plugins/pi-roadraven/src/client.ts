// The pane's line to the running RoadRaven app: its local WebSocket Event API, found through the
// sentinel file the app writes at start. Pi commands and timers cannot call MCP tools, so the pane
// asks the app directly, with the same method names the MCP tools forward to.
// Nothing here runs at import time: the caller creates a client (in session_start) and closes it.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RawNode } from "@roadraven/hud-core/roadmap";
import type { HudConnKind, HudError } from "@roadraven/hud-core/types";
import { APP_VERSION } from "./version";

export type ClientError = Error & {
	code?: string;
	hint?: string;
	data?: unknown;
};

export type ClientOptions = {
	source: string;
	// Sent in hello; a version other than the app's makes the app show a version-mismatch toast.
	version?: string;
	install?: string;
	sentinelPath?: string;
	now?: () => number;
	timeoutMs?: number;
	// After a failed dial, requests fail at once (offline) for this long instead of dialing again.
	retryMs?: number;
};

// A node as readRoadmap returns it: a fully completed subtree is a stub with its child count.
export type TrimmedNode = RawNode & { childCount?: number };

export type Roadmap = {
	nodes: TrimmedNode[];
	// The document's own title (hud-core roadmapTitle picks between it and a single root's title).
	title: string;
	filePath: string | null;
	revision: number;
};

export type RoadRavenClient = {
	request<T = unknown>(
		method: string,
		params?: Record<string, unknown>,
	): Promise<T>;
	readRoadmap(): Promise<Roadmap>;
	// Why the app can't be used right now, or null when the last request went through.
	state(): HudError | null;
	close(): Promise<void>;
};

const CODE_KINDS: Record<string, HudConnKind> = {
	app_not_running: "offline",
	no_file_loaded: "noFile",
	result_too_large: "tooLarge",
};

export const connKindOf = (err: unknown): HudConnKind =>
	CODE_KINDS[(err as ClientError | undefined)?.code ?? ""] ?? "other";

const clientError = (
	message: string,
	fields: Omit<ClientError, "name" | "message"> = {},
): ClientError => Object.assign(new Error(message), fields);

const offline = (why: string) =>
	clientError(`RoadRaven is not running (${why}).`, {
		code: "app_not_running",
	});

// Where the app writes event-api.json: the same user data dir as packages/desktop settings.ts.
function defaultSentinelPath(): string {
	const home = process.env.HOME || process.env.USERPROFILE || homedir();
	const dir =
		process.platform === "win32"
			? process.env.LOCALAPPDATA || join(home, "AppData", "Local")
			: process.platform === "darwin"
				? join(home, "Library", "Application Support")
				: process.env.XDG_CONFIG_HOME || join(home, ".config");
	return join(dir, "RoadRaven", "event-api.json");
}

function isPidAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		// EPERM: the process exists but belongs to someone else.
		return (e as NodeJS.ErrnoException).code === "EPERM";
	}
}

// The app's socket URL; a missing sentinel or one left behind by a dead app means offline.
function sentinelUrl(path: string): string {
	let s: { url?: unknown; pid?: unknown };
	try {
		s = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw offline("no event-api.json");
	}
	if (typeof s.url !== "string" || typeof s.pid !== "number")
		throw offline("unreadable event-api.json");
	if (!isPidAlive(s.pid)) throw offline("stale event-api.json");
	return s.url;
}

type Pending = {
	resolve: (v: unknown) => void;
	reject: (e: unknown) => void;
	timer: ReturnType<typeof setTimeout>;
};

type Frame = {
	type?: unknown;
	id?: unknown;
	result?: unknown;
	error?: { code?: string; message?: string; hint?: string; data?: unknown };
};

export function createRoadRavenClient(opts: ClientOptions): RoadRavenClient {
	const now = opts.now ?? Date.now;
	const timeoutMs = opts.timeoutMs ?? 10_000;
	const retryMs = opts.retryMs ?? 5_000;
	const path = opts.sentinelPath ?? defaultSentinelPath();
	const pending = new Map<string, Pending>();
	let ws: WebSocket | null = null;
	let dialing: Promise<WebSocket> | null = null;
	let failed: { at: number; err: ClientError } | null = null;
	let everOpen = false;
	let closed = false;
	let last: HudError | null = null;

	const closedError = () => clientError("RoadRaven client closed.");

	function rejectAll(err: Error) {
		for (const p of pending.values()) {
			clearTimeout(p.timer);
			p.reject(err);
		}
		pending.clear();
	}

	function onMessage(evt: MessageEvent) {
		let msg: Frame;
		try {
			msg = JSON.parse(String(evt.data));
		} catch {
			return;
		}
		const entry =
			msg.type === "response" && typeof msg.id === "string"
				? pending.get(msg.id)
				: undefined;
		if (!entry) return;
		clearTimeout(entry.timer);
		pending.delete(msg.id as string);
		if (!msg.error) return entry.resolve(msg.result);
		const { message, ...fields } = msg.error;
		entry.reject(clientError(message ?? "Unknown error", fields));
	}

	function dial(): Promise<WebSocket> {
		const url = sentinelUrl(path);
		return new Promise((resolve, reject) => {
			const socket = new WebSocket(url);
			socket.addEventListener("open", () => {
				if (closed) {
					socket.close();
					return reject(closedError());
				}
				const { source, version = APP_VERSION, install } = opts;
				socket.send(
					JSON.stringify({ type: "hello", source, version, install }),
				);
				ws = socket;
				everOpen = true;
				resolve(socket);
			});
			socket.addEventListener("message", onMessage);
			socket.addEventListener("close", () => {
				if (ws === socket) {
					ws = null;
					rejectAll(clientError("WebSocket disconnected during request."));
				}
				reject(offline("connection refused")); // no-op once open
			});
		});
	}

	function connect(): Promise<WebSocket> {
		if (closed) return Promise.reject(closedError());
		if (ws) return Promise.resolve(ws);
		if (failed && now() - failed.at < retryMs)
			return Promise.reject(failed.err);
		dialing ??= Promise.resolve()
			.then(dial)
			.then(
				(socket) => {
					failed = null;
					return socket;
				},
				(err: ClientError) => {
					if (!closed) failed = { at: now(), err };
					throw err;
				},
			)
			.finally(() => {
				dialing = null;
			});
		return dialing;
	}

	function send<T>(socket: WebSocket, method: string, params: object) {
		return new Promise<T>((resolve, reject) => {
			const id = crypto.randomUUID();
			const timer = setTimeout(() => {
				pending.delete(id);
				reject(clientError(`Request timed out: ${method}`));
			}, timeoutMs);
			pending.set(id, {
				resolve: resolve as (v: unknown) => void,
				reject,
				timer,
			});
			socket.send(JSON.stringify({ type: "request", id, method, params }));
		});
	}

	function request<T>(method: string, params: Record<string, unknown> = {}) {
		return connect()
			.then((socket) => send<T>(socket, method, params))
			.then(
				(result) => {
					last = null;
					return result;
				},
				(err: ClientError) => {
					last = { kind: connKindOf(err), detail: err.message };
					throw err;
				},
			);
	}

	return {
		request,
		async readRoadmap() {
			const r = await request<RoadmapReply>("getRoadmap");
			return {
				nodes: (r.schema?.nodes ?? []).map(trim),
				title: String(r.schema?.title ?? ""),
				filePath: r.filePath ?? null,
				revision: r.revision ?? 0,
			};
		},
		state: () =>
			dialing && !everOpen ? { kind: "connecting", detail: "" } : last,
		async close() {
			if (closed) return;
			closed = true;
			rejectAll(closedError());
			ws?.close();
			ws = null;
		},
	};
}

type RoadmapReply = {
	schema?: { nodes?: RawNode[]; title?: unknown };
	filePath?: string | null;
	revision?: number;
};

const allCompleted = (n: RawNode): boolean =>
	n.status === "completed" && (n.children ?? []).every(allCompleted);

// The MCP wrapper's omitNotes + hideCompleted, done here because the raw socket's getRoadmap takes
// no arguments: notes and timestamps go, and a subtree that is completed throughout becomes a stub.
function trim(n: RawNode): TrimmedNode {
	const { id, title, status, type, children } = n;
	if (allCompleted(n))
		return {
			id,
			title,
			status,
			...(type === undefined ? {} : { type }),
			childCount: children?.length ?? 0,
		};
	const {
		notes: _notes,
		createdAt: _created,
		updatedAt: _updated,
		children: _children,
		...rest
	} = n as RawNode & { createdAt?: unknown; updatedAt?: unknown };
	return children ? { ...rest, children: children.map(trim) } : rest;
}
