// `roadraven-mcp serve`, and a bare `roadraven-mcp` typed in a terminal: runs
// RoadRaven in the browser for a human, with no MCP client on stdin. Pure
// helpers here (tested); runServe does the waiting. Everything is printed to
// stderr, as stdout belongs to the MCP protocol in the other mode.
import { homedir } from "node:os";
import {
	canOpenBrowser,
	ensureHost,
	type HostOutcome,
	isServing,
	parsePort,
	resolveWorkspaceDir,
	stopHost,
} from "./embeddedHost";
import { followPlans } from "./plans/follow";
import { readSentinel, type SentinelData } from "./sentinel";

export interface ServeOptions {
	mode: "serve";
	noOpen: boolean;
	port?: number;
	help: boolean;
	/** A bad command line; runServe prints it with the usage and exits 1. */
	error?: string;
}

export type Cli =
	| { mode: "init" | "plans"; args: string[] }
	| { mode: "mcp" }
	| ServeOptions;

function portOption(
	raw: string | undefined,
): Pick<ServeOptions, "port" | "error"> {
	const port = parsePort(raw);
	if (port !== undefined) return { port };
	return {
		error: `--port needs a number from 1 to 65535, got ${raw ?? "nothing"}.`,
	};
}

function parseServeArgs(args: string[]): ServeOptions {
	const serve: ServeOptions = { mode: "serve", noOpen: false, help: false };
	const rest = [...args];
	for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
		if (arg === "--no-open") serve.noOpen = true;
		else if (arg === "--help" || arg === "-h") serve.help = true;
		else if (arg === "--port") Object.assign(serve, portOption(rest.shift()));
		else if (arg.startsWith("--port=")) {
			Object.assign(serve, portOption(arg.slice("--port=".length)));
		} else serve.error = `Unknown option: ${arg}`;
	}
	return serve;
}

/**
 * What the command line asks for. `init` and `serve` are explicit. A bare
 * command is the MCP stdio server when an MCP client started it (stdin is a
 * pipe), and `serve` when a human typed it in a terminal. Where no host is
 * shipped (the copy the desktop app installs) a bare command is always the
 * MCP server, as it was before browser mode.
 */
export function parseCli(
	argv: string[],
	where: { stdinIsTty: boolean; hostShipped: boolean },
): Cli {
	const [command, ...rest] = argv;
	if (command === "init" || command === "plans") {
		return { mode: command, args: rest };
	}
	if (command === "serve") return parseServeArgs(rest);
	if (where.stdinIsTty && where.hostShipped) return parseServeArgs(argv);
	return { mode: "mcp" };
}

export const USAGE = `Usage: roadraven-mcp [serve] [--no-open] [--port <n>]
       roadraven-mcp init [--level project|user] [--yes]

serve   Run RoadRaven in your browser until you press Ctrl+C. This is also
        what a bare "roadraven-mcp" does in a terminal. Started by an MCP
        client instead, the same command is the MCP server.
        --no-open   do not open the browser
        --port <n>  port to listen on (default 47921)
init    Add a RoadRaven planning section to a CLAUDE.md.
plans   Keep <dir>/.roadraven/plans.roadmap.json in step with the plan files
        other tools wrote there (serve does this by itself in such a folder).
        roadraven-mcp plans [dir] [--once] [--out <file>]`;

export const CONNECT_HELP = `Connect an agent. Its MCP server starts RoadRaven by itself when nothing is running:

  Claude Code   claude mcp add roadraven -- npx -y @roadraven/mcp
  Codex         codex mcp add roadraven -- npx -y @roadraven/mcp
  Cursor, VS Code and other MCP hosts, in their MCP config
  ("mcpServers" in Cursor, "servers" in VS Code):
                "roadraven": { "command": "npx", "args": ["-y", "@roadraven/mcp"] }`;

const DESKTOP_APP_URL =
	"https://github.com/Shuffzord/RoadRaven/releases/latest";

/**
 * What the desktop app adds to this command: it runs without an agent
 * session. Nothing on macOS, where there is no desktop app yet.
 */
function desktopAppLine(platform: string): string[] {
	return platform === "darwin"
		? []
		: [`Want it always on? Get the desktop app: ${DESKTOP_APP_URL}`, ""];
}

/** The lines shown once RoadRaven answers at `sentinel.browserUrl`. */
export function describeRunning(
	sentinel: SentinelData,
	outcome: HostOutcome,
	opened: boolean,
	workspaceDir: string | null,
	platform: string,
): string {
	const lines =
		outcome === "host"
			? [
					`RoadRaven is running. ${opened ? "It opens in your browser at:" : "Open it in a browser:"}`,
					"",
					`  ${sentinel.browserUrl}`,
					"",
					...desktopAppLine(platform),
					workspaceDir
						? `Agents may open and save roadmap files in ${workspaceDir}`
						: "No workspace folder: start this in a project folder, or set ROADRAVEN_WORKSPACE, so that agents can open and save roadmap files there.",
				]
			: [
					`RoadRaven is already running in the browser (process ${sentinel.pid}). Open it at:`,
					"",
					`  ${sentinel.browserUrl}`,
					"",
					"This command takes over if that process stops.",
				];
	return [...lines, "", CONNECT_HELP, "", "Press Ctrl+C to stop."].join("\n");
}

const currentWorkspaceDir = () =>
	resolveWorkspaceDir(process.env, process.cwd(), homedir());

const WATCH_MS = 2_000;

const say = (text: string) => {
	process.stderr.write(`${text}\n`);
};

/** Prints where RoadRaven runs, once per address. Returns the address shown. */
async function announce(
	outcome: HostOutcome,
	opened: boolean,
	shown: string | undefined,
): Promise<string | undefined> {
	const sentinel = await readSentinel({ maxAttempts: 1 });
	if (!sentinel.ok || !sentinel.browserUrl) return shown;
	if (sentinel.browserUrl === shown) return shown;
	const workspaceDir = currentWorkspaceDir();
	say(
		describeRunning(sentinel, outcome, opened, workspaceDir, process.platform),
	);
	return sentinel.browserUrl;
}

async function serveUntilStopped(
	openBrowser: boolean,
	port: number | undefined,
): Promise<number> {
	const plans = followPlans(currentWorkspaceDir(), say);
	const stopped = new Promise<true>((resolve) => {
		process.once("SIGINT", () => resolve(true));
		process.once("SIGTERM", () => resolve(true));
	});
	let shown: string | undefined;
	for (let first = true; ; first = false) {
		// Each round is cheap while something is running. When the process
		// that hosts RoadRaven stops, this one becomes the host.
		const outcome = await Promise.race([
			ensureHost({ openBrowser, port, bootFile: plans?.out }),
			stopped,
		]);
		if (outcome === true) break;
		if (first && outcome === "unavailable") {
			say(
				"RoadRaven could not start in the browser. This copy of the server may have no host beside it (run `npx @roadraven/mcp`), or another process is still starting one: try again in a moment.",
			);
			return 1;
		}
		shown = await announce(outcome, openBrowser, shown);
		const wait = new Promise<false>((r) => setTimeout(r, WATCH_MS, false));
		if (await Promise.race([stopped, wait])) break;
	}
	plans?.stop();
	await stopHost();
	return 0;
}

/** CLI entry for `serve`. Resolves to the process exit code. */
export async function runServe(opts: ServeOptions): Promise<number> {
	if (opts.error) {
		say(`${opts.error}\n\n${USAGE}`);
		return 1;
	}
	if (opts.help) {
		say(USAGE);
		return 0;
	}
	const running = await readSentinel({ maxAttempts: 1 });
	// Answering, not merely a live pid: see isServing.
	const desktopApp =
		running.ok && running.mode !== "browser" && (await isServing(running.port));
	if (running.ok && desktopApp) {
		say(
			`The RoadRaven desktop app is already running (Event API at ${running.url}), and agents connect to it. Nothing to start.\n\n${CONNECT_HELP}`,
		);
		return 0;
	}
	const open = !opts.noOpen && canOpenBrowser(process.env, process.platform);
	return serveUntilStopped(open, opts.port);
}
