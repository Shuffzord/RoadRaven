import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
	brief,
	framed,
	goneToast,
	runEndText,
	runText,
	tokensOf,
} from "@roadraven/hud-core/plan";
import {
	describeAction,
	flatten,
	type RawNode,
} from "@roadraven/hud-core/roadmap";
import { afterEach, describe, expect, test, vi } from "vitest";
import { CUSTOM_TYPE } from "../src/actions";
import { liveData } from "../src/live";
import { isBusy, type PaneData } from "../src/pane";
import {
	busyToast,
	createRuns,
	failedToast,
	NOT_FOUND,
	notStartedToast,
	type RunsHost,
	type Session,
	startedToast,
} from "../src/run";

const tree = (status = "not-started"): RawNode[] => [
	{
		id: "root",
		title: "Pi plan",
		status: "in-progress",
		children: [
			{ id: "b", title: "Later", status },
			{ id: "c", title: "Also later", status: "not-started" },
			{ id: "d", title: "Third", status: "not-started" },
			{ id: "e", title: "Fourth", status: "not-started" },
		],
	},
];

const NODES = flatten(tree());
const node = (id: string) => {
	const n = NODES.find((x) => x.id === id);
	if (!n) throw new Error(id);
	return n;
};

// A child process whose stdout the test writes JSON lines into.
type FakeChild = EventEmitter & {
	pid?: number;
	stdout: PassThrough;
	stderr: PassThrough;
};

let nextPid = 100;
function fakeChild(hasPid = true): FakeChild {
	const c = new EventEmitter() as FakeChild;
	c.pid = hasPid ? nextPid++ : undefined;
	c.stdout = new PassThrough();
	c.stderr = new PassThrough();
	return c;
}

const tick = () => new Promise((r) => setImmediate(r));

async function emit(c: FakeChild, ...events: object[]) {
	for (const e of events) c.stdout.write(`${JSON.stringify(e)}\n`);
	await tick();
}

async function exit(c: FakeChild, code: number, stderr = "") {
	if (stderr) c.stderr.write(stderr);
	await tick();
	c.emit("close", code);
	await tick();
}

const TOOL = {
	type: "tool_execution_start",
	toolCallId: "c1",
	toolName: "bash",
	args: { command: "bun run test" },
};
const USAGE = { input: 1000, output: 200, cacheRead: 300, cacheWrite: 0 };
const ASSISTANT = {
	type: "message_end",
	message: { role: "assistant", content: [], usage: USAGE },
};
const TOKENS = tokensOf({
	input_tokens: USAGE.input,
	output_tokens: USAGE.output,
	cache_read_input_tokens: USAGE.cacheRead,
	cache_creation_input_tokens: USAGE.cacheWrite,
});

function setup(
	opts: { status?: string; notes?: string; child?: () => FakeChild } = {},
) {
	const data: PaneData = { ...liveData(), error: null };
	data.snap = { title: "Pi plan", nodes: NODES };
	const children: FakeChild[] = [];
	const said: { text: string; level: string }[] = [];
	const request = vi.fn(async (method: string) =>
		method === "getNode"
			? { node: { id: "b", notes: opts.notes ?? "First line\nsecond line" } }
			: {},
	);
	const readRoadmap = vi.fn(async () => ({
		nodes: tree(opts.status),
		title: "Doc",
		filePath: "/r.json",
		revision: 3,
	}));
	const spawn = vi.fn((_command: string, _args: string[], _opts: unknown) => {
		const c = opts.child ? opts.child() : fakeChild();
		children.push(c);
		return c as unknown as ChildProcess;
	});
	const killTree = vi.fn();
	const host = {
		client: { request: request as never, readRoadmap },
		pi: { sendMessage: vi.fn() },
		data: () => data,
		apply: (fn: (d: PaneData) => void) => fn(data),
		notify: (text: string, level: string) => said.push({ text, level }),
		refresh: vi.fn(() => Promise.resolve()),
		session: (): Session => ({
			cwd: "/work",
			model: { provider: "anthropic", id: "claude-sonnet-4-5" },
			thinking: "high",
		}),
		spawn: spawn as never,
		invocation: (args: string[]) => ({ command: "pi", args }),
		killTree,
	} satisfies RunsHost;
	const runs = createRuns(host);
	return { data, children, said, request, spawn, killTree, host, runs };
}

type Setup = ReturnType<typeof setup>;
let current: Setup | undefined;
afterEach(() => {
	current?.runs.stop();
	current = undefined;
	vi.useRealTimers();
});
const start = (o?: Parameters<typeof setup>[0]) => {
	current = setup(o);
	return current;
};

const agentOf = (s: Setup, nodeId: string) => {
	const id = s.data.owner[nodeId];
	return id ? s.data.who[id] : undefined;
};

describe("Start agent", () => {
	test("spawns one pi with the HUD's task, and the pane follows its events to done", async () => {
		const s = start();
		await s.runs.start("b");
		expect(s.spawn).toHaveBeenCalledTimes(1);
		expect(s.spawn).toHaveBeenCalledWith(
			"pi",
			[
				"--mode",
				"json",
				"-p",
				"--no-session",
				"--model",
				"anthropic/claude-sonnet-4-5",
				"--thinking",
				"high",
				brief(node("b")),
			],
			expect.objectContaining({ cwd: "/work" }),
		);
		const agentId = s.data.owner.b;
		expect(agentId).toBeTruthy();
		expect(agentOf(s, "b")).toMatchObject({
			label: "rr: Later",
			model: "claude-sonnet-4-5",
			effort: "high",
			isDone: false,
		});
		expect(isBusy(s.data, "b")).toBe(true);
		expect(s.data.starts.b).toBeUndefined();
		expect(s.said).toEqual([{ text: startedToast(node("b")), level: "info" }]);

		const [child] = s.children;
		if (!child || !agentId) throw new Error("no child");
		await emit(child, { type: "session", id: "x" }, TOOL);
		expect(s.data.act[agentId]).toBe(
			describeAction({ tool: "bash", command: "bun run test" }),
		);
		await emit(child, ASSISTANT);
		expect(agentOf(s, "b")?.tokens).toBe(TOKENS);
		await exit(child, 0);
		expect(agentOf(s, "b")).toMatchObject({ isDone: true, tokens: TOKENS });
		expect(s.data.act[agentId]).toBeUndefined();
		expect(isBusy(s.data, "b")).toBe(false);
		expect(s.said).toHaveLength(1);
	});

	test("without a session model or thinking level, neither flag is passed", async () => {
		const s = start();
		s.host.session = () => ({
			cwd: "/work",
			model: undefined,
			thinking: undefined,
		});
		await createRuns(s.host).start("b");
		expect(s.spawn.mock.calls[0]?.[1]).toEqual([
			"--mode",
			"json",
			"-p",
			"--no-session",
			brief(node("b")),
		]);
		expect(agentOf(s, "b")).toMatchObject({
			model: "default",
			effort: "default",
		});
		for (const c of s.children) await exit(c, 0);
	});

	test("the main session is told once, without a turn", async () => {
		const s = start();
		await s.runs.start("b");
		const [child] = s.children;
		if (!child) throw new Error("no child");
		await emit(child, TOOL, ASSISTANT);
		await exit(child, 0);
		expect(s.host.pi.sendMessage).toHaveBeenCalledTimes(2);
		expect(s.host.pi.sendMessage).toHaveBeenNthCalledWith(
			1,
			{
				customType: CUSTOM_TYPE,
				content: framed(runText(node("b"))),
				display: true,
			},
			{ triggerTurn: false },
		);
	});

	test("a clean exit tells the main session how it ended, without a turn", async () => {
		const s = start();
		await s.runs.start("b");
		const [child] = s.children;
		if (!child) throw new Error("no child");
		await exit(child, 0);
		expect(s.host.pi.sendMessage).toHaveBeenCalledTimes(2);
		expect(s.host.pi.sendMessage).toHaveBeenLastCalledWith(
			{
				customType: CUSTOM_TYPE,
				content: framed(runEndText(node("b"))),
				display: true,
			},
			{ triggerTurn: false },
		);
	});

	test("a failed exit names the code and the last stderr line", async () => {
		const s = start();
		await s.runs.start("b");
		const [child] = s.children;
		if (!child) throw new Error("no child");
		await exit(child, 2, "boom\nNo API key found for anthropic\n");
		const detail = "exit 2: No API key found for anthropic";
		expect(s.host.pi.sendMessage).toHaveBeenCalledTimes(2);
		expect(s.host.pi.sendMessage).toHaveBeenLastCalledWith(
			expect.objectContaining({
				content: framed(runEndText(node("b"), detail)),
			}),
			{ triggerTurn: false },
		);
		expect(runEndText(node("b"), detail)).toContain("exit 2");
	});

	test("no end note once stopped", async () => {
		const s = start();
		await s.runs.start("b");
		const [child] = s.children;
		if (!child) throw new Error("no child");
		s.runs.stop();
		await exit(child, 1);
		expect(s.host.pi.sendMessage).toHaveBeenCalledTimes(1);
	});

	test("a double press starts one process", async () => {
		const s = start();
		await Promise.all([s.runs.start("b"), s.runs.start("b")]);
		await s.runs.start("b");
		expect(s.spawn).toHaveBeenCalledTimes(1);
	});

	test("a node no longer not-started in a fresh read spawns nothing", async () => {
		const s = start({ status: "in-progress" });
		await s.runs.start("b");
		expect(s.spawn).not.toHaveBeenCalled();
		expect(s.said).toEqual([{ text: goneToast(node("b")), level: "warning" }]);
		expect(isBusy(s.data, "b")).toBe(false);
		expect(s.host.pi.sendMessage).not.toHaveBeenCalled();
	});

	test("a non-zero exit says it failed and marks the agent done", async () => {
		const s = start();
		await s.runs.start("b");
		const [child] = s.children;
		if (!child) throw new Error("no child");
		await exit(child, 2, "boom\nNo API key found for anthropic\n");
		expect(agentOf(s, "b")?.isDone).toBe(true);
		expect(s.said.at(-1)).toEqual({
			text: failedToast(node("b"), "exit 2: No API key found for anthropic"),
			level: "error",
		});
	});

	test("pi missing from PATH says so and records no agent", async () => {
		const s = start({
			child: () => {
				const c = fakeChild(false);
				setImmediate(() =>
					c.emit(
						"error",
						Object.assign(new Error("spawn pi ENOENT"), { code: "ENOENT" }),
					),
				);
				return c;
			},
		});
		await s.runs.start("b");
		await tick();
		expect(s.said).toEqual([
			{ text: notStartedToast(NOT_FOUND), level: "error" },
		]);
		expect(s.data.owner.b).toBeUndefined();
		expect(Object.keys(s.data.who)).toEqual([]);
		expect(s.host.pi.sendMessage).not.toHaveBeenCalled();
		expect(isBusy(s.data, "b")).toBe(false);
	});

	test("at most three run at once", async () => {
		const s = start();
		for (const id of ["b", "c", "d", "e"]) await s.runs.start(id);
		expect(s.spawn).toHaveBeenCalledTimes(3);
		expect(s.said.at(-1)).toEqual({ text: busyToast(3), level: "warning" });
		expect(isBusy(s.data, "e")).toBe(false);
		const [first] = s.children;
		if (!first) throw new Error("no child");
		await exit(first, 0);
		await s.runs.start("e");
		expect(s.spawn).toHaveBeenCalledTimes(4);
	});

	test("stop kills every running child and leaves no timers", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
		const s = start();
		await s.runs.start("b");
		await s.runs.start("c");
		const [one, two] = s.children;
		if (!one || !two) throw new Error("no child");
		await exit(two, 0);
		s.runs.stop();
		expect(s.killTree).toHaveBeenCalledTimes(1);
		expect(s.killTree).toHaveBeenCalledWith(one.pid);
		expect(vi.getTimerCount()).toBe(0);
		const before = s.said.length;
		await exit(one, 1);
		expect(s.said).toHaveLength(before);
		await s.runs.start("d");
		expect(s.spawn).toHaveBeenCalledTimes(2);
	});
});

describe("Run", () => {
	test("fetches the node's notes once for the confirm row", async () => {
		const s = start({ notes: "  Do the thing\r\nthen more  " });
		s.data.confirmId = "b";
		await s.runs.ask("b");
		expect(s.request).toHaveBeenCalledTimes(1);
		expect(s.request).toHaveBeenCalledWith("getNode", { nodeId: "b" });
		expect(s.data.runNotes).toBe("Do the thing\nthen more");
	});

	test("notes that arrive after the confirm row closed are dropped", async () => {
		const s = start();
		s.data.confirmId = "b";
		const asked = s.runs.ask("b");
		s.data.confirmId = "";
		await asked;
		expect(s.data.runNotes ?? "").toBe("");
	});
});

describe("real spawn", () => {
	// A stand-in for `pi --mode json -p …`, run by node itself: one tool call, one assistant
	// message with usage, exit 0. Its events are the test's own constants.
	const FAKE_PI = [
		`for (const e of ${JSON.stringify([{ type: "session", id: "fake" }, TOOL, ASSISTANT])})`,
		"process.stdout.write(JSON.stringify(e) + String.fromCharCode(10));",
	].join(" ");

	test("a node script standing in for pi runs through to done", async () => {
		const s = start();
		const runs = createRuns({
			...s.host,
			spawn: undefined,
			invocation: (args) => ({
				command: process.execPath,
				args: ["-e", FAKE_PI, "--", ...args],
			}),
			session: () => ({
				cwd: process.cwd(),
				model: undefined,
				thinking: undefined,
			}),
		});
		await runs.start("b");
		await vi.waitFor(() => expect(agentOf(s, "b")?.isDone).toBe(true), {
			timeout: 10_000,
		});
		expect(agentOf(s, "b")?.tokens).toBe(TOKENS);
		expect(s.said).toEqual([{ text: startedToast(node("b")), level: "info" }]);
		runs.stop();
	});

	test("a missing executable is reported as not found", async () => {
		const s = start();
		const runs = createRuns({
			...s.host,
			spawn: undefined,
			invocation: (args) => ({ command: "rr-no-such-pi-binary", args }),
		});
		await runs.start("b");
		await vi.waitFor(() => expect(s.said).toHaveLength(1));
		expect(s.said[0]).toEqual({
			text: notStartedToast(NOT_FOUND),
			level: "error",
		});
	});
});
