// Browser mode. With no RoadRaven desktop app running, this MCP server starts
// the RoadRaven host in its own process: the same Event API the app runs,
// plus the canvas served to a browser tab. The host is a separate file
// (host.js) that only the npm package ships. The single-file copy of this
// server that the desktop app installs has none beside it, so there
// ensureHost() answers "unavailable" and tools report app_not_running as
// before.
//
// One host per user data folder. MCP server processes elect it with a lock
// file; the others connect to it as ordinary Event API clients, and one of
// them takes over when the host process dies (wsClient's connect loop calls
// ensureHost() whenever the sentinel is not live).
import { randomUUID } from "node:crypto";
import {
	existsSync,
	linkSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	unlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
	HostHandle,
	HostOptions as HostStartOptions,
} from "../../../shared/hostContract";
import { isPidAlive, readSentinel } from "./sentinel";
import { getUserDataDir } from "./userData";
import { PACKAGE_VERSION } from "./version";

// What `startHost` of host.js takes and returns. Types only: host.js itself
// is loaded at run time (see defaultHostSource), never bundled.
export type { HostHandle, HostOptions as HostStartOptions };

interface HostModule {
	startHost(opts: HostStartOptions): Promise<HostHandle>;
}

/** Where the host comes from. Tests pass a fake; the default is host.js. */
export interface HostSource {
	exists(): boolean;
	load(): Promise<HostModule>;
}

/**
 * - "host": this process runs the host.
 * - "client": a desktop app or another process's host is running.
 * - "unavailable": nothing is running and this process cannot start a host.
 */
export type HostOutcome = "host" | "client" | "unavailable";

export interface EnsureHostOptions {
	/**
	 * `serve`: open the browser as soon as the host is up, and leave it to
	 * the caller to say where RoadRaven runs.
	 */
	openBrowser?: boolean;
	/**
	 * `--port`: the only port tried. Without it the host picks one as the
	 * desktop app does (ROADRAVEN_EVENT_PORT, settings.json, 47921 and up).
	 */
	port?: number;
}

const LOCK_FILENAME = "host.lock";
// The holder touches its lock this often. A lock that was not touched for
// LOCK_STALE_MS has no host behind it, even when its pid is alive: after a
// crash or a reboot the pid can belong to another program.
const LOCK_HEARTBEAT_MS = 5_000;
const LOCK_STALE_MS = 15_000;
// How long a process that lost the election waits for the winner's sentinel.
const ELECTION_WAIT_MS = 10_000;
const ELECTION_POLL_MS = 100;
// A browser tab left open by an earlier host retries every 5 s at most
// (hostLink.ts in the desktop package). A new host waits this long for it
// before opening another tab.
const TAB_RECONNECT_MS = 6_000;

interface LockData {
	pid: number;
	startedAt: string;
	id: string;
}

function readText(path: string): string | null {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

function isLockStale(lockPath: string, raw: string): boolean {
	let age: number;
	try {
		age = Date.now() - statSync(lockPath).mtimeMs;
	} catch {
		return false; // released since it was read: the next attempt creates it
	}
	if (age > LOCK_STALE_MS) return true;
	try {
		return !isPidAlive((JSON.parse(raw) as LockData).pid);
	} catch {
		return false; // created but not written yet
	}
}

// Two processes can find the same stale lock. A plain unlink by the second
// one would delete the lock the first one has just taken, so the file is
// moved aside first (only one rename succeeds) and put back when it turns out
// to be a newer lock.
function removeStaleLock(lockPath: string, staleRaw: string): void {
	const aside = `${lockPath}.${randomUUID()}`;
	try {
		renameSync(lockPath, aside);
	} catch {
		return; // another process removed it
	}
	if (readText(aside) !== staleRaw) {
		try {
			linkSync(aside, lockPath);
		} catch {
			// a newer lock is already in place
		}
	}
	rmSync(aside, { force: true });
}

/**
 * Take the host election lock: created with `wx`, so exactly one process
 * succeeds. A stale lock (dead pid, or no heartbeat) is removed and the
 * creation retried once. Throws when the file cannot be created at all.
 */
export function acquireHostLock(lockPath: string, id: string): boolean {
	mkdirSync(dirname(lockPath), { recursive: true });
	for (let attempt = 0; attempt < 2; attempt++) {
		const data: LockData = {
			pid: process.pid,
			startedAt: new Date().toISOString(),
			id,
		};
		try {
			writeFileSync(lockPath, JSON.stringify(data), { flag: "wx" });
			return true;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
		}
		const raw = readText(lockPath);
		if (raw === null) continue;
		if (!isLockStale(lockPath, raw)) return false;
		removeStaleLock(lockPath, raw);
	}
	return false;
}

/** Remove the lock, but only when it is the one `id` took. */
export function releaseHostLock(lockPath: string, id: string): void {
	try {
		const held = JSON.parse(readFileSync(lockPath, "utf8")) as LockData;
		if (held.id === id) unlinkSync(lockPath);
	} catch {
		// gone or unreadable: nothing to release
	}
}

/** A TCP port as typed after `--port`; undefined when it is not one. */
export function parsePort(raw: string | undefined): number | undefined {
	const port = Number(raw);
	return raw && Number.isInteger(port) && port >= 1 && port <= 65535
		? port
		: undefined;
}

/**
 * The directory in which agents may open and save roadmap files without a
 * human opening one first: ROADRAVEN_WORKSPACE, else the directory the server
 * was started in. The filesystem root and the home directory are too wide to
 * hand over, so they give none.
 */
export function resolveWorkspaceDir(
	env: Record<string, string | undefined>,
	cwd: string,
	home: string,
): string | null {
	if (env.ROADRAVEN_WORKSPACE) return resolve(cwd, env.ROADRAVEN_WORKSPACE);
	const dir = resolve(cwd);
	if (dir === parse(dir).root) return null;
	if (home && dir === resolve(home)) return null;
	return dir;
}

const isOn = (value: string | undefined) =>
	value !== undefined && value !== "" && value !== "0" && value !== "false";

// Set where the machine running this server is not the one the user sits at.
const REMOTE_SESSION_VARS = [
	"SSH_CONNECTION",
	"SSH_CLIENT",
	"SSH_TTY",
	"CODESPACES",
	"GITPOD_WORKSPACE_ID",
	"CLOUD_SHELL",
	"REMOTE_CONTAINERS",
	"CLAUDE_CODE_REMOTE",
];

/**
 * Whether opening a browser from this process can show the user anything.
 * False with ROADRAVEN_NO_OPEN or CI set, in an SSH or cloud session, and on
 * Linux (or another Unix) without a display.
 */
export function canOpenBrowser(
	env: Record<string, string | undefined>,
	platform: string,
): boolean {
	if (isOn(env.ROADRAVEN_NO_OPEN) || isOn(env.CI)) return false;
	if (REMOTE_SESSION_VARS.some((name) => isOn(env[name]))) return false;
	if (platform === "win32" || platform === "darwin") return true;
	return isOn(env.DISPLAY) || isOn(env.WAYLAND_DISPLAY);
}

const SERVICE_MARKER = "roadraven-event-api";
const PROBE_TIMEOUT_MS = 1_000;

/**
 * Whether RoadRaven's Event API answers on `port` (`GET /`, the marker the
 * desktop app and the host both serve). The sentinel's pid being alive is
 * not proof: after a kill -9 the file stays, and by the time someone reads
 * it the pid can belong to any other process.
 */
export async function isServing(port: number): Promise<boolean> {
	try {
		const res = await fetch(`http://127.0.0.1:${port}/`, {
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		const body = (await res.json()) as { service?: unknown };
		return body.service === SERVICE_MARKER;
	} catch {
		return false;
	}
}

// Held in variables so that no bundler resolves them: `bun build` must
// neither pull host.js into index.js nor fail when the file is absent (the
// desktop app builds this server as one file).
const HOST_FILE = "./host.js";
const WEB_DIR = "./web/";

const shippedHost: HostSource = {
	exists: () => existsSync(fileURLToPath(new URL(HOST_FILE, import.meta.url))),
	load: () =>
		import(
			/* @vite-ignore */ new URL(HOST_FILE, import.meta.url).href
		) as Promise<HostModule>,
};

const logToStderr = (line: string) => {
	process.stderr.write(`${line}\n`);
};

export function createHostElection(
	source: HostSource = shippedHost,
	log: (line: string) => void = logToStderr,
) {
	const id = randomUUID();
	let handle: HostHandle | null = null;
	let heldLock: string | null = null;
	let heartbeat: ReturnType<typeof setInterval> | null = null;
	let inFlight: Promise<HostOutcome> | null = null;
	// The browser is opened by this process at most once per host it runs.
	let browserOffered = false;
	let hostStartedAt = 0;

	function release(): void {
		process.off("exit", release);
		if (heartbeat) clearInterval(heartbeat);
		heartbeat = null;
		if (heldLock) releaseHostLock(heldLock, id);
		heldLock = null;
	}

	function tryLock(): boolean {
		const lockPath = join(getUserDataDir(), LOCK_FILENAME);
		if (!acquireHostLock(lockPath, id)) return false;
		heldLock = lockPath;
		heartbeat = setInterval(() => {
			try {
				const now = new Date();
				utimesSync(lockPath, now, now);
			} catch {
				// the lock is gone; a later ensureHost() sorts it out
			}
			void stepDownIfReplaced();
		}, LOCK_HEARTBEAT_MS);
		heartbeat.unref();
		// Last resort for an exit that does not go through stopHost().
		process.on("exit", release);
		return true;
	}

	// One stop at a time, shared by every caller: SIGTERM and the MCP client
	// closing stdin often arrive together, and a second caller that found the
	// handle already cleared would give up the lock and let the process exit
	// while the first was still writing the last edits.
	let stopping: Promise<void> | null = null;

	function stopHost(): Promise<void> {
		stopping ??= (async () => {
			await inFlight;
			const running = handle;
			handle = null;
			try {
				await running?.stop();
			} finally {
				release();
			}
		})().finally(() => {
			stopping = null;
		});
		return stopping;
	}

	// The sentinel says who answers the Event API. When it names another live
	// process (the desktop app was started, or a second host came up after
	// all), this host stops, and this process's client reconnects to that one.
	async function stepDownIfReplaced(): Promise<void> {
		const sentinel = await readSentinel({ maxAttempts: 1 });
		if (!handle || !sentinel.ok || sentinel.pid === process.pid) return;
		if (!(await isServing(sentinel.port))) return;
		log(
			`RoadRaven: process ${sentinel.pid} now answers the Event API, stopping the host in this one.`,
		);
		await stopHost();
	}

	async function becomeHost(opts: EnsureHostOptions): Promise<HostOutcome> {
		try {
			const { startHost } = await source.load();
			handle = await startHost({
				webDir: fileURLToPath(new URL(WEB_DIR, import.meta.url)),
				workspaceDir: resolveWorkspaceDir(
					process.env,
					process.cwd(),
					homedir(),
				),
				version: PACKAGE_VERSION,
				openBrowser: opts.openBrowser === true,
				port: opts.port,
				userSpecifiedPort: opts.port === undefined ? undefined : true,
				log,
			});
		} catch (err) {
			release();
			const reason = err instanceof Error ? err.message : String(err);
			log(`RoadRaven: could not start in the browser: ${reason}`);
			return "unavailable";
		}
		browserOffered = opts.openBrowser === true;
		hostStartedAt = Date.now();
		if (opts.openBrowser === undefined) {
			log(`RoadRaven: no desktop app running, serving ${handle.browserUrl}`);
		}
		return "host";
	}

	async function elect(opts: EnsureHostOptions): Promise<HostOutcome> {
		const deadline = Date.now() + ELECTION_WAIT_MS;
		for (;;) {
			const sentinel = await readSentinel({ maxAttempts: 1 });
			if (sentinel.ok && (await isServing(sentinel.port))) return "client";
			if (!source.exists()) return "unavailable";
			try {
				if (tryLock()) return becomeHost(opts);
			} catch (err) {
				const reason = err instanceof Error ? err.message : String(err);
				log(`RoadRaven: could not take the host lock: ${reason}`);
				return "unavailable";
			}
			// Another process holds the lock: its sentinel is about to appear,
			// or it gives the lock up and the next round takes it.
			if (Date.now() >= deadline) return "unavailable";
			await new Promise((r) => setTimeout(r, ELECTION_POLL_MS));
		}
	}

	return {
		/**
		 * Make sure something answers the Event API: leave a running desktop
		 * app or host alone, otherwise start the host here or wait for the
		 * process that is starting it. Concurrent calls share one run.
		 */
		ensureHost(opts: EnsureHostOptions = {}): Promise<HostOutcome> {
			if (handle) return Promise.resolve("host");
			inFlight ??= elect(opts).finally(() => {
				inFlight = null;
			});
			return inFlight;
		},

		/** Stop the host if this process runs it, and give up the lock. */
		stopHost,

		/**
		 * Called for every tool call that reaches the roadmap. The first one
		 * opens the browser when this process runs the host, no tab is
		 * connected and a browser can be shown (canOpenBrowser). On a host
		 * that has only just started, it first gives an open tab time to
		 * reconnect.
		 */
		offerBrowser(): void {
			if (!handle || browserOffered) return;
			browserOffered = true;
			const host = handle;
			const open = () => {
				if (host !== handle || host.tabCount() > 0) return;
				if (canOpenBrowser(process.env, process.platform)) host.openBrowser();
			};
			const wait = hostStartedAt + TAB_RECONNECT_MS - Date.now();
			if (wait <= 0) open();
			else setTimeout(open, wait).unref();
		},
	};
}

const election = createHostElection();

export const ensureHost = election.ensureHost;
export const stopHost = election.stopHost;
export const offerBrowser = election.offerBrowser;
/** False in the single-file copy the desktop app installs. */
export const hostShipped = () => shippedHost.exists();
