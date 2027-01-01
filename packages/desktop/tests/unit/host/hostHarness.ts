// Shared by the host tests: a throwaway user-data directory and workspace,
// and a WebSocket peer that plays either role a host talks to — an MCP
// producer on the Event API, or a browser tab on /rpc.
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import WebSocket, { type ClientOptions } from "ws";

/**
 * Whether this machine lets the test create a symlink. Windows refuses
 * (EPERM) without Developer Mode or elevation; the tests about links say
 * "skipped" there instead of failing on the set-up.
 */
export const canSymlink: boolean = (() => {
	const dir = mkdtempSync(join(tmpdir(), "rr-link-probe-"));
	try {
		symlinkSync(dir, join(dir, "probe"), "dir");
		return true;
	} catch {
		return false;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
})();

export interface Sandbox {
	base: string;
	workspace: string;
	webDir: string;
	remove(): void;
}

/**
 * Points every platform's user-data and log directory at a fresh temp
 * directory (the variables getUserDataDir / getLogDirectory read) and lays
 * out a workspace and a one-page web app next to it.
 */
export function makeSandbox(): Sandbox {
	// realpath: the host answers with paths as the file system sees them, and
	// the temp directory is itself behind a symlink on macOS.
	const base = realpathSync(mkdtempSync(join(tmpdir(), "rr-host-")));
	vi.stubEnv("HOME", base);
	vi.stubEnv("USERPROFILE", base);
	vi.stubEnv("LOCALAPPDATA", join(base, "local"));
	vi.stubEnv("XDG_CONFIG_HOME", join(base, "config"));
	vi.stubEnv("XDG_DATA_HOME", join(base, "data"));
	vi.stubEnv("ROADRAVEN_FILE", "");
	vi.stubEnv("ROADRAVEN_EVENT_PORT", "");
	vi.stubEnv("ROADRAVEN_ALLOWED_HOSTS", "");
	const workspace = join(base, "workspace");
	const webDir = join(base, "web");
	mkdirSync(workspace);
	mkdirSync(join(webDir, "assets"), { recursive: true });
	writeFileSync(
		join(webDir, "index.html"),
		"<!doctype html><title>app</title>",
	);
	writeFileSync(join(webDir, "assets", "app-1a2b.js"), "export {};");
	return {
		base,
		workspace,
		webDir,
		// Windows holds the folder of a process for a moment after it has ended.
		remove: () =>
			rmSync(base, {
				recursive: true,
				force: true,
				maxRetries: 10,
				retryDelay: 100,
			}),
	};
}

export interface Frame {
	type?: string;
	id?: string;
	method?: string;
	name?: string;
	params?: unknown;
	payload?: unknown;
	// biome-ignore lint/suspicious/noExplicitAny: tests read fields off untyped wire results
	result?: any;
	error?: { code?: string; message?: string; hint?: string; data?: unknown };
}

export class Peer {
	/** Every frame received, in order. */
	readonly frames: Frame[] = [];
	private readonly waiters = new Set<() => void>();
	private nextId = 0;

	constructor(private readonly ws: WebSocket) {
		ws.on("message", (raw) => {
			this.frames.push(JSON.parse(raw.toString()) as Frame);
			for (const wake of [...this.waiters]) wake();
		});
	}

	send(frame: unknown): void {
		this.ws.send(JSON.stringify(frame));
	}

	/** The first frame matching `predicate` at or after position `from`. */
	async next(
		predicate: (frame: Frame) => boolean,
		from = 0,
		timeoutMs = 10_000,
	): Promise<Frame> {
		const deadline = Date.now() + timeoutMs;
		for (;;) {
			const found = this.frames.slice(from).find(predicate);
			if (found) return found;
			const left = deadline - Date.now();
			if (left <= 0) {
				throw new Error(
					`no matching frame within ${timeoutMs} ms; got ${JSON.stringify(this.frames.slice(from)).slice(0, 600)}`,
				);
			}
			await new Promise<void>((resolve) => {
				const wake = (): void => {
					clearTimeout(timer);
					this.waiters.delete(wake);
					resolve();
				};
				const timer = setTimeout(wake, left);
				this.waiters.add(wake);
			});
		}
	}

	/** Sends a request frame and resolves with its response frame. */
	async request(method: string, params: unknown = {}): Promise<Frame> {
		const id = `t${++this.nextId}`;
		this.send({ type: "request", id, method, params });
		return this.next((f) => f.type === "response" && f.id === id);
	}

	/** Like request(), but fails the test on an error response. */
	async call(method: string, params: unknown = {}): Promise<Frame["result"]> {
		const response = await this.request(method, params);
		if (response.error) {
			throw new Error(`${method} failed: ${JSON.stringify(response.error)}`);
		}
		return response.result;
	}

	/** Messages of one name received at or after position `from`. */
	messages(name: string, from = 0): Frame[] {
		return this.frames
			.slice(from)
			.filter((f) => f.type === "message" && f.name === name);
	}

	close(): Promise<void> {
		return new Promise((resolve) => {
			if (this.ws.readyState === WebSocket.CLOSED) return resolve();
			this.ws.once("close", () => resolve());
			this.ws.close();
		});
	}
}

export function connect(url: string, options?: ClientOptions): Promise<Peer> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url, options);
		const peer = new Peer(ws);
		ws.once("open", () => resolve(peer));
		ws.once("error", reject);
	});
}

/** The HTTP status a refused WebSocket handshake came back with. */
export function handshakeStatus(
	url: string,
	options?: ClientOptions,
): Promise<number> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url, options);
		ws.once("unexpected-response", (_req, res) => {
			resolve(res.statusCode ?? 0);
			res.resume();
		});
		ws.once("open", () => {
			ws.close();
			reject(new Error("handshake was accepted"));
		});
		ws.once("error", reject);
	});
}

/** Lets pending microtasks and the next I/O turn run. */
export function settle(ms = 30): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
