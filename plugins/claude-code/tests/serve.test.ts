// Command line of the published binary: which of the three modes (MCP stdio
// server, `serve` for a human, `init`) a given invocation is, and what
// `serve` prints.
import { describe, expect, it } from "vitest";
import { CONNECT_HELP, describeRunning, parseCli, USAGE } from "../src/serve";

const pipe = { stdinIsTty: false, hostShipped: true };
const terminal = { stdinIsTty: true, hostShipped: true };

const serve = (over: Record<string, unknown> = {}) => ({
	mode: "serve",
	noOpen: false,
	help: false,
	...over,
});

describe("parseCli", () => {
	it("is the MCP server when an MCP client starts it (stdin is a pipe)", () => {
		expect(parseCli([], pipe)).toEqual({ mode: "mcp" });
	});

	it("ignores options when an MCP client starts it", () => {
		expect(parseCli(["--no-open"], pipe)).toEqual({ mode: "mcp" });
	});

	it("is serve when a human runs it in a terminal", () => {
		expect(parseCli([], terminal)).toEqual(serve());
	});

	it("is serve with the explicit subcommand, whatever stdin is", () => {
		expect(parseCli(["serve"], pipe)).toEqual(serve());
		expect(parseCli(["serve"], terminal)).toEqual(serve());
	});

	it("stays the MCP server in a terminal where no host is shipped (the desktop app's copy)", () => {
		expect(parseCli([], { stdinIsTty: true, hostShipped: false })).toEqual({
			mode: "mcp",
		});
	});

	it("still takes an explicit serve where no host is shipped, so that it can say why", () => {
		expect(
			parseCli(["serve"], { stdinIsTty: true, hostShipped: false }),
		).toEqual(serve());
	});

	it("keeps init, with its own arguments", () => {
		const args = ["--level", "project", "--yes"];
		expect(parseCli(["init", ...args], terminal)).toEqual({
			mode: "init",
			args,
		});
		expect(parseCli(["init"], pipe)).toEqual({ mode: "init", args: [] });
	});

	it.each([
		[["serve", "--no-open"], { noOpen: true }],
		[["--no-open"], { noOpen: true }],
		[["serve", "--port", "48000"], { port: 48000 }],
		[["--port=48000", "--no-open"], { port: 48000, noOpen: true }],
		[["serve", "--help"], { help: true }],
		[["-h"], { help: true }],
	])("reads %j", (argv, expected) => {
		expect(parseCli(argv, terminal)).toEqual(serve(expected));
	});

	it.each([
		[["serve", "--port", "abc"], "got abc"],
		[["serve", "--port"], "got nothing"],
		[["serve", "--port=70000"], "got 70000"],
		[["serve", "--frobnicate"], "Unknown option: --frobnicate"],
		[["start"], "Unknown option: start"],
	])("reports the mistake in %j", (argv, message) => {
		const cli = parseCli(argv, terminal);
		expect(cli.mode).toBe("serve");
		expect((cli as { error?: string }).error).toContain(message);
	});
});

describe("what serve prints", () => {
	const sentinel = {
		port: 47921,
		url: "ws://127.0.0.1:47921",
		startedAt: "2026-12-30T10:00:00.000Z",
		pid: 4242,
		mode: "browser" as const,
		browserUrl: "http://127.0.0.1:47921/?t=abc",
	};

	it("gives the copy-paste lines for the MCP hosts", () => {
		expect(CONNECT_HELP).toContain(
			"claude mcp add roadraven -- npx -y @roadraven/mcp",
		);
		expect(CONNECT_HELP).toContain(
			'"roadraven": { "command": "npx", "args": ["-y", "@roadraven/mcp"] }',
		);
		// The JSON line is valid inside an object.
		const entry = CONNECT_HELP.split("\n").find((l) =>
			l.trim().startsWith('"roadraven"'),
		);
		expect(JSON.parse(`{${entry}}`)).toEqual({
			roadraven: { command: "npx", args: ["-y", "@roadraven/mcp"] },
		});
	});

	it("shows the address, the workspace and the config lines when it hosts", () => {
		const text = describeRunning(
			sentinel,
			"host",
			true,
			"/home/u/proj",
			"linux",
		);
		expect(text).toContain("  http://127.0.0.1:47921/?t=abc\n");
		expect(text).toContain("It opens in your browser at:");
		expect(text).toContain("/home/u/proj");
		expect(text).toContain(CONNECT_HELP);
		expect(text).toContain("Press Ctrl+C to stop.");
	});

	it("says what the desktop app is for, in one line under the link", () => {
		const text = describeRunning(
			sentinel,
			"host",
			true,
			"/home/u/proj",
			"linux",
		);
		expect(text).toContain(
			"  http://127.0.0.1:47921/?t=abc\n\nWant it always on? Get the desktop app: https://github.com/Shuffzord/RoadRaven/releases/latest\n",
		);
		expect(
			describeRunning(sentinel, "host", true, "/home/u/proj", "win32"),
		).toContain("Get the desktop app");
	});

	it("does not mention the desktop app on macOS, where there is none", () => {
		for (const outcome of ["host", "client"] as const) {
			expect(
				describeRunning(sentinel, outcome, true, "/home/u/proj", "darwin"),
			).not.toContain("desktop app");
		}
	});

	it("asks the user to open the address when it does not open a browser", () => {
		const text = describeRunning(
			sentinel,
			"host",
			false,
			"/home/u/proj",
			"linux",
		);
		expect(text).toContain("Open it in a browser:");
		expect(text).not.toContain("It opens in your browser");
	});

	it("says how to get a workspace when there is none", () => {
		const text = describeRunning(sentinel, "host", true, null, "linux");
		expect(text).toContain("ROADRAVEN_WORKSPACE");
	});

	it("names the other process when RoadRaven already runs in the browser", () => {
		const text = describeRunning(
			sentinel,
			"client",
			true,
			"/home/u/proj",
			"linux",
		);
		expect(text).toContain("already running in the browser (process 4242)");
		expect(text).toContain("  http://127.0.0.1:47921/?t=abc\n");
		expect(text).not.toContain("/home/u/proj");
	});

	it("documents every option in the usage text", () => {
		for (const word of ["serve", "--no-open", "--port", "init", "--level"]) {
			expect(USAGE).toContain(word);
		}
	});
});
