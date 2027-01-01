// Shared by the host tests: a throwaway user-data directory and workspace,
// and a WebSocket peer that plays either role a host talks to — an MCP
// producer on the Event API, or a browser tab on /rpc.

import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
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

// Windows PowerShell: who has its working directory in a folder. Win32_Process
// does not say, so it is read from the process (64-bit offsets).
const WHO_ON_WINDOWS = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Cwd {
  [DllImport("kernel32")] static extern IntPtr OpenProcess(int a, bool b, int id);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32")] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] to, IntPtr n, out IntPtr got);
  [DllImport("ntdll")] static extern int NtQueryInformationProcess(IntPtr h, int c, IntPtr[] to, int n, out int got);
  static byte[] Read(IntPtr h, long at, int n) { var b = new byte[n]; IntPtr g; return ReadProcessMemory(h, (IntPtr)at, b, (IntPtr)n, out g) ? b : null; }
  public static string Of(int id) {
    var h = OpenProcess(0x410, false, id); if (h == IntPtr.Zero) return null;
    try {
      var info = new IntPtr[6]; int got;
      if (NtQueryInformationProcess(h, 0, info, 48, out got) != 0) return null;
      var at = Read(h, (long)info[1] + 0x20, 8); if (at == null) return null;
      var dir = Read(h, BitConverter.ToInt64(at, 0) + 0x38, 16); if (dir == null) return null;
      var text = Read(h, BitConverter.ToInt64(dir, 8), BitConverter.ToUInt16(dir, 0));
      return text == null ? null : Encoding.Unicode.GetString(text);
    } finally { CloseHandle(h); }
  }
}
'@
Get-CimInstance Win32_Process | ForEach-Object {
  $cwd = [Cwd]::Of($_.ProcessId)
  if ($cwd -like "$env:RR_FOLDER*") { "$($_.ProcessId) (parent $($_.ParentProcessId), since $($_.CreationDate)) $($_.CommandLine) [in $cwd]" }
}`;

/** The processes whose working directory is in `folder`, for a message. */
function whoIsIn(folder: string): string {
	try {
		if (process.platform === "win32")
			return execFileSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-EncodedCommand",
					Buffer.from(WHO_ON_WINDOWS, "utf16le").toString("base64"),
				],
				{
					encoding: "utf-8",
					env: { ...process.env, RR_FOLDER: folder },
					stdio: ["ignore", "pipe", "ignore"],
					timeout: 4000,
				},
			).trim();
		return readdirSync("/proc")
			.filter((pid) => /^\d+$/.test(pid))
			.flatMap((pid) => {
				try {
					if (!readlinkSync(`/proc/${pid}/cwd`).startsWith(folder)) return [];
					const line = readFileSync(`/proc/${pid}/cmdline`, "utf-8");
					return `${pid} ${line.replaceAll("\0", " ")}`;
				} catch {
					return [];
				}
			})
			.join("\n");
	} catch (err) {
		return `could not ask: ${String(err)}`;
	}
}

/** Under the 10 s a hook may take, with time left to ask who is in there. */
const REMOVE_WITHIN_MS = 4000;

/**
 * Tries again while Windows holds the folder of a process. Not rmSync with
 * maxRetries: up to Node 23 that gives up at once when the first rmdir says
 * EBUSY, and the asynchronous one multiplies its waits per folder level.
 */
export async function removeFolder(folder: string): Promise<void> {
	const deadline = Date.now() + REMOVE_WITHIN_MS;
	for (;;) {
		try {
			return await rm(folder, { recursive: true, force: true });
		} catch (err) {
			if (Date.now() > deadline)
				throw new Error(
					`${String(err)}\nProcesses in the folder:\n${whoIsIn(folder) || "none"}`,
				);
			await settle(100);
		}
	}
}

export interface Sandbox {
	base: string;
	workspace: string;
	webDir: string;
	remove(): Promise<void>;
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
		remove: () => removeFolder(base),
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
