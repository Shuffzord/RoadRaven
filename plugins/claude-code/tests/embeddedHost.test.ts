// Browser mode: the host election (lock file), what a process does when it
// wins, loses or has no host to start, and the pure helpers around it. The
// host itself is a fake here; browserMode.e2e.test.ts runs the real one.
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	acquireHostLock,
	canOpenBrowser,
	createHostElection,
	type HostHandle,
	type HostSource,
	type HostStartOptions,
	parsePort,
	releaseHostLock,
	resolveWorkspaceDir,
} from "../src/embeddedHost";
import { getSentinelPath, getUserDataDir } from "../src/userData";
import { PACKAGE_VERSION } from "../src/version";

// The pid of a process that has already exited.
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

const lockOf = (pid: number, id = "someone-else") =>
	JSON.stringify({ pid, startedAt: new Date().toISOString(), id });

const longAgo = new Date(Date.now() - 60_000);

let sandbox: string;
const saved = { ...process.env };

beforeEach(() => {
	// Every sentinel in these tests names a port that answers as RoadRaven,
	// unless a test says otherwise.
	vi.stubGlobal("fetch", async () =>
		Response.json({ service: "roadraven-event-api", ok: true }),
	);
	sandbox = mkdtempSync(join(tmpdir(), "rr-host-test-"));
	// Every platform's user data folder resolves inside the sandbox.
	Object.assign(process.env, {
		HOME: sandbox,
		USERPROFILE: sandbox,
		LOCALAPPDATA: sandbox,
		XDG_CONFIG_HOME: sandbox,
	});
	delete process.env.ROADRAVEN_EVENT_PORT;
	delete process.env.ROADRAVEN_WORKSPACE;
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
	process.env = { ...saved };
	rmSync(sandbox, { recursive: true, force: true });
});

describe("host election lock", () => {
	const lockPath = () => join(sandbox, "RoadRaven", "host.lock");

	it("is taken by the first process and refused to the second", () => {
		expect(acquireHostLock(lockPath(), "a")).toBe(true);
		expect(acquireHostLock(lockPath(), "b")).toBe(false);
		expect(JSON.parse(readFileSync(lockPath(), "utf8"))).toMatchObject({
			pid: process.pid,
			id: "a",
		});
	});

	it("is released only by its holder", () => {
		acquireHostLock(lockPath(), "a");
		releaseHostLock(lockPath(), "b");
		expect(existsSync(lockPath())).toBe(true);
		releaseHostLock(lockPath(), "a");
		expect(existsSync(lockPath())).toBe(false);
		expect(acquireHostLock(lockPath(), "b")).toBe(true);
	});

	it("replaces a lock whose process is dead", () => {
		acquireHostLock(lockPath(), "a");
		writeFileSync(lockPath(), lockOf(deadPid()));
		expect(acquireHostLock(lockPath(), "b")).toBe(true);
		expect(JSON.parse(readFileSync(lockPath(), "utf8")).id).toBe("b");
	});

	it("replaces a lock nobody has touched, though its pid is alive (a reused pid)", () => {
		acquireHostLock(lockPath(), "a");
		utimesSync(lockPath(), longAgo, longAgo);
		expect(acquireHostLock(lockPath(), "b")).toBe(true);
	});

	it("leaves a lock that is being written alone", () => {
		acquireHostLock(lockPath(), "a");
		writeFileSync(lockPath(), "");
		expect(acquireHostLock(lockPath(), "b")).toBe(false);
	});

	it("leaves no file behind after replacing a stale lock", () => {
		acquireHostLock(lockPath(), "a");
		writeFileSync(lockPath(), lockOf(deadPid()));
		acquireHostLock(lockPath(), "b");
		expect(readdirSync(join(sandbox, "RoadRaven"))).toEqual(["host.lock"]);
	});
});

function writeSentinel(pid: number, extra: Record<string, string> = {}) {
	mkdirSync(getUserDataDir(), { recursive: true });
	writeFileSync(
		getSentinelPath(),
		JSON.stringify({
			port: 47921,
			url: "ws://127.0.0.1:47921",
			startedAt: new Date().toISOString(),
			pid,
			...extra,
		}),
	);
}

// A stand-in for host.js: startHost writes the sentinel like the real host.
function fakeHost(opts: { startDelayMs?: number; fail?: string } = {}) {
	const handle: HostHandle = {
		port: 47921,
		url: "http://127.0.0.1:47921/",
		browserUrl: "http://127.0.0.1:47921/?t=token",
		// Like the real host: removes the sentinel only when it is its own.
		stop: vi.fn(async () => {
			const sentinel = JSON.parse(readFileSync(getSentinelPath(), "utf8"));
			if (sentinel.browserUrl) rmSync(getSentinelPath());
		}),
		openBrowser: vi.fn(),
		tabCount: vi.fn(() => 0),
	};
	const startHost = vi.fn(async (_: HostStartOptions) => {
		if (opts.startDelayMs) {
			await new Promise((r) => setTimeout(r, opts.startDelayMs));
		}
		if (opts.fail) throw new Error(opts.fail);
		writeSentinel(process.pid, {
			mode: "browser",
			browserUrl: handle.browserUrl,
		});
		return handle;
	});
	const source: HostSource = {
		exists: () => true,
		load: async () => ({ startHost }),
	};
	return { handle, startHost, source };
}

const silent = () => {
	// the election's log lines are not under test
};
const lockFile = () => join(getUserDataDir(), "host.lock");

describe("ensureHost", () => {
	it("starts the host when nothing is running, and stops it again", async () => {
		const host = fakeHost();
		const election = createHostElection(host.source, silent);

		expect(await election.ensureHost()).toBe("host");
		expect(host.startHost).toHaveBeenCalledTimes(1);
		expect(JSON.parse(readFileSync(lockFile(), "utf8")).pid).toBe(process.pid);
		// Already the host: no second start.
		expect(await election.ensureHost()).toBe("host");
		expect(host.startHost).toHaveBeenCalledTimes(1);

		await election.stopHost();
		expect(host.handle.stop).toHaveBeenCalledTimes(1);
		expect(existsSync(lockFile())).toBe(false);
	});

	it("passes the package's web folder, version and workspace to the host, and leaves the port to it", async () => {
		process.env.ROADRAVEN_WORKSPACE = join(sandbox, "project");
		// The host reads this itself, with the desktop app's precedence.
		process.env.ROADRAVEN_EVENT_PORT = "48000";
		const host = fakeHost();
		const election = createHostElection(host.source, silent);
		await election.ensureHost();

		const opts = host.startHost.mock.calls[0][0];
		expect(opts).toMatchObject({
			workspaceDir: join(sandbox, "project"),
			version: PACKAGE_VERSION,
			openBrowser: false,
			port: undefined,
			userSpecifiedPort: undefined,
		});
		expect(opts.webDir).toMatch(/[\\/]web[\\/]$/);
		await election.stopHost();
	});

	it("passes --port as the only port to try, and whether to open the browser", async () => {
		const host = fakeHost();
		const election = createHostElection(host.source, silent);
		await election.ensureHost({ openBrowser: true, port: 48000 });

		expect(host.startHost.mock.calls[0][0]).toMatchObject({
			openBrowser: true,
			port: 48000,
			userSpecifiedPort: true,
		});
		await election.stopHost();
	});

	it("shares one stop between overlapping callers: the second waits for the first to finish", async () => {
		const host = fakeHost();
		let stopped = false;
		vi.mocked(host.handle.stop).mockImplementation(async () => {
			// Writing the last edits takes a moment.
			await new Promise((r) => setTimeout(r, 80));
			stopped = true;
		});
		const election = createHostElection(host.source, silent);
		await election.ensureHost();

		// SIGTERM, and the MCP client closing stdin right after it.
		const first = election.stopHost();
		const second = election.stopHost();
		await second;

		expect(stopped).toBe(true);
		expect(host.handle.stop).toHaveBeenCalledTimes(1);
		// The lock goes only once the host has stopped.
		expect(existsSync(lockFile())).toBe(false);
		await first;
	});

	it("does not trust a sentinel whose port answers nothing, though its pid is alive (kill -9, then a reused pid)", async () => {
		writeSentinel(process.pid);
		vi.stubGlobal("fetch", async () => {
			throw new Error("ECONNREFUSED");
		});
		const host = fakeHost();
		const election = createHostElection(host.source, silent);

		expect(await election.ensureHost()).toBe("host");
		expect(host.startHost).toHaveBeenCalledTimes(1);
		await election.stopHost();
	});

	it("does not trust a sentinel whose port is some other program's", async () => {
		writeSentinel(process.pid);
		vi.stubGlobal("fetch", async () => Response.json({ hello: "world" }));
		const host = fakeHost();
		const election = createHostElection(host.source, silent);

		expect(await election.ensureHost()).toBe("host");
		await election.stopHost();
	});

	it("does nothing when a desktop app or a host is already running", async () => {
		writeSentinel(process.pid);
		const host = fakeHost();
		const election = createHostElection(host.source, silent);

		expect(await election.ensureHost()).toBe("client");
		expect(host.startHost).not.toHaveBeenCalled();
		expect(existsSync(lockFile())).toBe(false);
	});

	it("is unavailable without host.js, and takes no lock (the desktop app's copy)", async () => {
		const load = vi.fn();
		const election = createHostElection({ exists: () => false, load }, silent);

		expect(await election.ensureHost()).toBe("unavailable");
		expect(load).not.toHaveBeenCalled();
		expect(existsSync(lockFile())).toBe(false);
	});

	it("gives the lock up when the host fails to start", async () => {
		const lines: string[] = [];
		const host = fakeHost({ fail: "port 47921 is taken" });
		const election = createHostElection(host.source, (l) => lines.push(l));

		expect(await election.ensureHost()).toBe("unavailable");
		expect(existsSync(lockFile())).toBe(false);
		expect(lines.join("\n")).toContain("port 47921 is taken");
	});

	it("elects one host among two contenders; the other connects as a client", async () => {
		const a = fakeHost({ startDelayMs: 150 });
		const b = fakeHost({ startDelayMs: 150 });
		const first = createHostElection(a.source, silent);
		const second = createHostElection(b.source, silent);

		const outcomes = await Promise.all([
			first.ensureHost(),
			second.ensureHost(),
		]);

		expect(outcomes.sort()).toEqual(["client", "host"]);
		expect(a.startHost.mock.calls.length + b.startHost.mock.calls.length).toBe(
			1,
		);
		await first.stopHost();
		await second.stopHost();
	});

	it("shares one start between concurrent calls of the same process", async () => {
		const host = fakeHost({ startDelayMs: 50 });
		const election = createHostElection(host.source, silent);

		expect(
			await Promise.all([election.ensureHost(), election.ensureHost()]),
		).toEqual(["host", "host"]);
		expect(host.startHost).toHaveBeenCalledTimes(1);
		await election.stopHost();
	});

	it("takes over from a host process that died, leaving lock and sentinel behind", async () => {
		const pid = deadPid();
		writeSentinel(pid);
		writeFileSync(lockFile(), lockOf(pid));

		const host = fakeHost();
		const election = createHostElection(host.source, silent);

		expect(await election.ensureHost()).toBe("host");
		expect(host.startHost).toHaveBeenCalledTimes(1);
		expect(JSON.parse(readFileSync(getSentinelPath(), "utf8")).pid).toBe(
			process.pid,
		);
		await election.stopHost();
	});

	it("steps down when another live process takes the sentinel (the desktop app started)", async () => {
		// Only the heartbeat is on fake time; file reads stay real.
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		const lines: string[] = [];
		const host = fakeHost();
		const election = createHostElection(host.source, (l) => lines.push(l));
		await election.ensureHost();

		// Its own sentinel: the heartbeat only touches the lock.
		const lockedAt = statSync(lockFile()).mtimeMs;
		await new Promise((r) => setTimeout(r, 20));
		vi.advanceTimersByTime(5_000);
		expect(statSync(lockFile()).mtimeMs).toBeGreaterThan(lockedAt);
		await new Promise((r) => setTimeout(r, 20));
		expect(host.handle.stop).not.toHaveBeenCalled();

		writeSentinel(process.ppid);
		vi.advanceTimersByTime(5_000);
		await vi.waitFor(() => expect(host.handle.stop).toHaveBeenCalledTimes(1));
		await vi.waitFor(() => expect(existsSync(lockFile())).toBe(false));
		expect(lines.join("\n")).toContain(`process ${process.ppid} now answers`);
		// From here on this process is a client of that one.
		expect(await election.ensureHost()).toBe("client");
	});

	it("becomes the host when the contender that held the lock gives it up", async () => {
		const failing = fakeHost({ startDelayMs: 150, fail: "broken" });
		const host = fakeHost();
		const first = createHostElection(failing.source, silent);
		const second = createHostElection(host.source, silent);

		const firstOutcome = first.ensureHost();
		// `first` holds the lock by now: its election ran up to the first await.
		await vi.waitFor(() => expect(existsSync(lockFile())).toBe(true));
		const secondOutcome = second.ensureHost();

		expect(await firstOutcome).toBe("unavailable");
		expect(await secondOutcome).toBe("host");
		await second.stopHost();
	});
});

describe("offerBrowser (the first tool call that reaches the roadmap)", () => {
	const desktopEnv = { DISPLAY: ":0" };

	// A host that has been up for `upForMs`: by default long enough that a
	// tab left open earlier would have reconnected.
	async function hosting(tabs = 0, upForMs = 60_000) {
		const host = fakeHost();
		vi.mocked(host.handle.tabCount).mockReturnValue(tabs);
		const election = createHostElection(host.source, silent);
		await election.ensureHost();
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
		vi.setSystemTime(Date.now() + upForMs);
		return { host, election };
	}

	beforeEach(() => {
		for (const name of Object.keys(process.env)) {
			if (/^(CI|SSH_|CODESPACES|CLAUDE_CODE_REMOTE|ROADRAVEN_)/.test(name)) {
				delete process.env[name];
			}
		}
		Object.assign(process.env, desktopEnv);
	});

	it("opens the browser once per host", async () => {
		const { host, election } = await hosting();
		election.offerBrowser();
		election.offerBrowser();
		expect(host.handle.openBrowser).toHaveBeenCalledTimes(1);
		await election.stopHost();
	});

	it("gives a tab left open earlier time to reconnect to a host that just started", async () => {
		const { host, election } = await hosting(0, 1_000);
		election.offerBrowser();
		expect(host.handle.openBrowser).not.toHaveBeenCalled();

		// Nothing reconnected within the tab's retry interval: open one.
		vi.advanceTimersByTime(5_000);
		expect(host.handle.openBrowser).toHaveBeenCalledTimes(1);
		await election.stopHost();
	});

	it("opens no second tab when the earlier one reconnects in that time", async () => {
		const { host, election } = await hosting(0, 1_000);
		election.offerBrowser();
		vi.mocked(host.handle.tabCount).mockReturnValue(1);
		vi.advanceTimersByTime(5_000);
		expect(host.handle.openBrowser).not.toHaveBeenCalled();
		await election.stopHost();
	});

	it("does not open it when a tab is already connected, now or later", async () => {
		const { host, election } = await hosting(1);
		election.offerBrowser();
		vi.mocked(host.handle.tabCount).mockReturnValue(0);
		election.offerBrowser();
		expect(host.handle.openBrowser).not.toHaveBeenCalled();
		await election.stopHost();
	});

	it("does not open it with ROADRAVEN_NO_OPEN=1", async () => {
		process.env.ROADRAVEN_NO_OPEN = "1";
		const { host, election } = await hosting();
		election.offerBrowser();
		expect(host.handle.openBrowser).not.toHaveBeenCalled();
		await election.stopHost();
	});

	it("does nothing in a process that is not the host", () => {
		const host = fakeHost();
		const election = createHostElection(host.source, silent);
		election.offerBrowser();
		expect(host.handle.openBrowser).not.toHaveBeenCalled();
	});

	it("does not open it again when `serve` already did at start", async () => {
		const host = fakeHost();
		const election = createHostElection(host.source, silent);
		await election.ensureHost({ openBrowser: true });
		election.offerBrowser();
		expect(host.handle.openBrowser).not.toHaveBeenCalled();
		await election.stopHost();
	});
});

describe("canOpenBrowser", () => {
	it.each([
		["Windows", {}, "win32", true],
		["macOS", {}, "darwin", true],
		["Linux with X11", { DISPLAY: ":0" }, "linux", true],
		["Linux with Wayland", { WAYLAND_DISPLAY: "wayland-0" }, "linux", true],
		["Linux without a display", {}, "linux", false],
		["FreeBSD without a display", {}, "freebsd", false],
		["ROADRAVEN_NO_OPEN=1", { ROADRAVEN_NO_OPEN: "1" }, "darwin", false],
		["ROADRAVEN_NO_OPEN=0", { ROADRAVEN_NO_OPEN: "0" }, "darwin", true],
		["CI", { CI: "true" }, "win32", false],
		["CI=false", { CI: "false" }, "win32", true],
		[
			"an SSH session",
			{ SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22" },
			"darwin",
			false,
		],
		[
			"an SSH tty with X forwarding",
			{ SSH_TTY: "/dev/pts/0", DISPLAY: "localhost:10" },
			"linux",
			false,
		],
		["Codespaces", { CODESPACES: "true", DISPLAY: ":0" }, "linux", false],
		[
			"Claude Code on the web",
			{ CLAUDE_CODE_REMOTE: "true", DISPLAY: ":0" },
			"linux",
			false,
		],
		["Gitpod", { GITPOD_WORKSPACE_ID: "abc", DISPLAY: ":0" }, "linux", false],
	] as const)("%s", (_name, env, platform, expected) => {
		expect(canOpenBrowser(env, platform)).toBe(expected);
	});
});

describe("resolveWorkspaceDir", () => {
	const root = process.platform === "win32" ? "C:\\" : "/";
	const home = join(root, "home", "u");

	it("is the directory the server was started in", () => {
		expect(resolveWorkspaceDir({}, join(home, "proj"), home)).toBe(
			join(home, "proj"),
		);
	});

	it("is none for the home directory and the filesystem root", () => {
		expect(resolveWorkspaceDir({}, home, home)).toBeNull();
		expect(resolveWorkspaceDir({}, root, home)).toBeNull();
	});

	it("is ROADRAVEN_WORKSPACE when set, also for the home directory", () => {
		const env = { ROADRAVEN_WORKSPACE: home };
		expect(resolveWorkspaceDir(env, root, home)).toBe(home);
	});

	it("resolves a relative ROADRAVEN_WORKSPACE against the start directory", () => {
		const env = { ROADRAVEN_WORKSPACE: "plans" };
		expect(resolveWorkspaceDir(env, join(home, "proj"), home)).toBe(
			join(home, "proj", "plans"),
		);
	});

	it("keeps the start directory when the home directory is unknown", () => {
		expect(resolveWorkspaceDir({}, join(home, "proj"), "")).toBe(
			join(home, "proj"),
		);
	});
});

describe("parsePort", () => {
	it.each([
		["47921", 47921],
		["1", 1],
		["65535", 65535],
		["0", undefined],
		["65536", undefined],
		["80.5", undefined],
		["abc", undefined],
		["", undefined],
		[undefined, undefined],
	])("%s -> %s", (raw, port) => {
		expect(parsePort(raw)).toBe(port);
	});
});
