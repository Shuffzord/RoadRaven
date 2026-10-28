// Run → Start agent: a one-off `pi --mode json -p --no-session` process working the node, as the
// Claude Code HUD's runNode starts one sub-agent with $.agent.spawn (its README's "Agents it
// starts"): the same task text, the session's model, the session told without a turn. The pane
// draws the process from its JSON-lines events: its current tool call, its tokens, done on exit.
// The node's status is the sub-agent's to set through RoadRaven's tools, never the pane's.
// Started the way Pi's own subagent example starts one (examples/extensions/subagent).
import {
	type ChildProcess,
	spawn as nodeSpawn,
	type SpawnOptions,
	spawnSync,
} from "node:child_process";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	brief,
	errText,
	goneToast,
	isNotStarted,
	plainError,
	runEndText,
	runText,
	tokensOf,
} from "@roadraven/hud-core/plan";
import {
	cleanNotes,
	describeAction,
	flatten,
} from "@roadraven/hud-core/roadmap";
import type { HudNode } from "@roadraven/hud-core/types";
import { detailOf, tell } from "./actions";
import type { RoadRavenClient } from "./client";
import { isBusy, type PaneData } from "./pane";

export const MAX_RUNS = 3;
export const NOT_FOUND = "pi not found on PATH";
const STDERR_KEPT = 4096;

export const startedToast = (n: HudNode) =>
	`RoadRaven · agent started on ${n.title}`;
export const notStartedToast = (detail: string) =>
	`RoadRaven · could not start an agent: ${detail}`;
export const failedToast = (n: HudNode, detail: string) =>
	`RoadRaven · the agent on ${n.title} failed: ${detail}`;
export const busyToast = (max: number) =>
	`RoadRaven · ${max} agents already running; start another when one finishes`;

// What the sub-agent inherits from the session: its folder, model and thinking level.
export type Session = {
	cwd: string;
	model?: { provider: string; id: string };
	thinking?: string;
};

type Spawn = (
	command: string,
	args: string[],
	opts: SpawnOptions,
) => ChildProcess;

export type RunsHost = {
	client: Pick<RoadRavenClient, "request" | "readRoadmap">;
	pi: Pick<ExtensionAPI, "sendMessage">;
	data(): PaneData;
	apply(fn: (d: PaneData) => void): void;
	notify(text: string, level: "info" | "warning" | "error"): void;
	refresh(): Promise<void>;
	session(): Session;
	// For tests: the process starter, how `pi` is invoked, how a process tree is ended.
	spawn?: Spawn;
	invocation?: (args: string[]) => { command: string; args: string[] };
	killTree?: (pid: number) => void;
	max?: number;
};

export function piArgs(task: string, s: Session) {
	const args = ["--mode", "json", "-p", "--no-session"];
	if (s.model) args.push("--model", `${s.model.provider}/${s.model.id}`);
	if (s.thinking) args.push("--thinking", s.thinking);
	return [...args, task];
}

// As Pi's subagent example: inside pi, the same runtime and script (Windows has no pi.exe to
// find, only shims); a compiled pi is its own executable; anything else asks PATH for `pi`.
export function piInvocation(args: string[]) {
	const script = process.argv[1];
	if (script && !script.startsWith("/$bunfs/root/") && existsSync(script))
		return { command: process.execPath, args: [script, ...args] };
	if (!/^(node|bun)(\.exe)?$/.test(basename(process.execPath).toLowerCase()))
		return { command: process.execPath, args };
	return { command: "pi", args };
}

// Ends the process and everything it started (its tools, its MCP servers): taskkill /T on
// Windows, the process group elsewhere (the child leads one: it is spawned detached there).
export function killTree(pid: number) {
	try {
		if (process.platform === "win32")
			spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
				stdio: "ignore",
				windowsHide: true,
			});
		else process.kill(-pid, "SIGTERM");
	} catch {
		// already gone
	}
}

type PiUsage = {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
};
type PiEvent = {
	type?: unknown;
	toolName?: unknown;
	args?: unknown;
	message?: { role?: unknown; usage?: PiUsage };
};

const usageTokens = (u: PiUsage) =>
	tokensOf({
		input_tokens: u.input ?? 0,
		output_tokens: u.output ?? 0,
		cache_read_input_tokens: u.cacheRead ?? 0,
		cache_creation_input_tokens: u.cacheWrite ?? 0,
	});

function parse(line: string): PiEvent | undefined {
	try {
		const e = JSON.parse(line);
		return e && typeof e === "object" ? e : undefined;
	} catch {
		return undefined;
	}
}

// JSONL split on LF only (Pi's docs/json.md: readline would also split on U+2028).
function lineSplitter(onLine: (line: string) => void) {
	let rest = "";
	return {
		push(chunk: string) {
			const parts = (rest + chunk).split("\n");
			rest = parts.pop() ?? "";
			for (const p of parts) onLine(p);
		},
		end() {
			if (rest) onLine(rest);
			rest = "";
		},
	};
}

const lastLine = (text: string) =>
	text
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean)
		.pop();

const exitText = (code: number | null, stderr: string) => {
	const last = lastLine(stderr);
	return `exit ${code ?? "killed"}${last ? `: ${errText(last)}` : ""}`;
};

export type Runs = ReturnType<typeof createRuns>;

export function createRuns(h: RunsHost) {
	const spawn: Spawn = h.spawn ?? nodeSpawn;
	const invocation = h.invocation ?? piInvocation;
	const kill = h.killTree ?? killTree;
	const max = h.max ?? MAX_RUNS;
	// Agent id → pid of each process still running.
	const running = new Map<string, number>();
	let seq = 0;
	let isStopped = false;

	function onEvent(id: string, e: PiEvent) {
		if (e.type === "tool_execution_start" && typeof e.toolName === "string") {
			const action = describeAction({
				...(e.args as Record<string, unknown>),
				tool: e.toolName,
			});
			h.apply((d) => {
				d.act[id] = action;
			});
		}
		const usage = e.message?.usage;
		if (e.type === "message_end" && e.message?.role === "assistant" && usage)
			h.apply((d) => {
				const a = d.who[id];
				if (a)
					d.who[id] = { ...a, tokens: (a.tokens ?? 0) + usageTokens(usage) };
			});
	}

	function record(n: HudNode, id: string, s: Session) {
		h.apply((d) => {
			d.who[id] = {
				id,
				label: `rr: ${n.title}`,
				type: "pi",
				model: s.model?.id ?? "default",
				effort: s.thinking ?? "default",
				startedAt: Date.now(),
				isDone: false,
			};
			d.owner[n.id] = id;
		});
		tell(h.pi, runText(n));
		h.notify(startedToast(n), "info");
	}

	function markDone(id: string) {
		h.apply((d) => {
			const a = d.who[id];
			if (a) d.who[id] = { ...a, isDone: true };
			delete d.act[id];
		});
	}

	// A process that never started (no pid) is no agent: only its error is shown.
	function track(n: HudNode, id: string, child: ChildProcess, s: Session) {
		const pid = child.pid;
		if (pid !== undefined) {
			running.set(id, pid);
			record(n, id, s);
		}
		let stderr = "";
		let isOver = false;
		const out = lineSplitter((line) => {
			const e = isStopped ? undefined : parse(line);
			if (e) onEvent(id, e);
		});
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => out.push(chunk));
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => {
			stderr = (stderr + chunk).slice(-STDERR_KEPT);
		});
		const finish = (failure: string | undefined) => {
			if (isOver) return;
			isOver = true;
			running.delete(id);
			if (isStopped) return;
			out.end();
			if (pid !== undefined) {
				markDone(id);
				tell(h.pi, runEndText(n, failure));
			}
			if (failure)
				h.notify(
					pid === undefined
						? notStartedToast(failure)
						: failedToast(n, failure),
					"error",
				);
		};
		child.on("error", (err: NodeJS.ErrnoException) =>
			finish(err.code === "ENOENT" ? NOT_FOUND : errText(err)),
		);
		child.on("close", (code: number | null) =>
			finish(code === 0 ? undefined : exitText(code, stderr)),
		);
	}

	function launch(n: HudNode) {
		const s = h.session();
		const inv = invocation(piArgs(brief(n), s));
		const child = spawn(inv.command, inv.args, {
			cwd: s.cwd,
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
			detached: process.platform !== "win32",
		});
		track(n, `pi-run-${++seq}`, child, s);
	}

	async function runIfStillNew(n: HudNode) {
		const { nodes } = await h.client.readRoadmap();
		if (isStopped) return;
		if (!isNotStarted(flatten(nodes), n.id))
			return h.notify(goneToast(n), "warning");
		launch(n);
	}

	return {
		// Run opened the confirm row: its node's notes, read once, for its first line.
		async ask(id: string) {
			h.apply((d) => {
				d.runNotes = "";
			});
			let notes = "";
			try {
				const r = await h.client.request<{ node?: { notes?: unknown } }>(
					"getNode",
					{ nodeId: id },
				);
				notes = cleanNotes(String(r.node?.notes ?? ""));
			} catch {
				// the confirm row shows no notes line
			}
			if (h.data().confirmId === id)
				h.apply((d) => {
					d.runNotes = notes;
				});
		},
		// `starts` is claimed before the first await: a second press while one starts does nothing.
		async start(id: string) {
			const d = h.data();
			const n = d.snap.nodes.find((x) => x.id === id);
			h.apply((x) => {
				x.confirmId = "";
			});
			if (isStopped || !n || isBusy(d, id)) return;
			if (running.size + Object.keys(d.starts).length >= max)
				return h.notify(busyToast(max), "warning");
			h.apply((x) => {
				x.starts[id] = true;
			});
			try {
				await runIfStillNew(n);
			} catch (err) {
				h.notify(notStartedToast(plainError(detailOf(err))), "error");
			}
			h.apply((x) => {
				delete x.starts[id];
			});
			await h.refresh();
		},
		// Session shutdown: every process still running is ended with what it started.
		stop() {
			if (isStopped) return;
			isStopped = true;
			for (const pid of running.values()) kill(pid);
			running.clear();
		},
	};
}
