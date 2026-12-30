import type { On } from "claude-code";
import {
	type Engine,
	expect,
	type Mounted,
	mock,
	test,
} from "claude-code/testing";
import { barKey, EASE_MS } from "./bar";
import { MARK_MIN_COLUMNS } from "./draw";
import { CHOICE, NODE_MARKER } from "./plan";
import { MARK_CYCLE_MS, MARK_KEY, MARK_MODE, MARK_TICK_MS } from "./raven-mark";
import { SPINNER, SPINNER_VERBS, TITLE_MAX } from "./spinner";

const STORE_KEY = "attribution:/work/plan.roadraven.json";
// Attribution a previous session left behind: the agent that worked n1.
const saved = {
	agents: {
		a1: {
			id: "a1",
			label: "auth-worker",
			type: "general-purpose",
			model: "claude-haiku-5-5",
			effort: "low",
			startedAt: 0,
			isDone: false,
		},
	},
	owners: { n1: "a1" },
	seenUat: [],
};

const roadmap = {
	revision: 1,
	filePath: "/work/plan.roadraven.json",
	schema: {
		nodes: [
			{
				id: "root",
				title: "Root",
				status: "not-started",
				notes: "Root brief\nsecond line",
				children: [
					{ id: "n1", title: "Wire auth", status: "in-progress", type: "task" },
					{
						id: "p1",
						title: "Search phase",
						status: "in-progress",
						children: [
							{ id: "t1", title: "Index", status: "completed" },
							{
								id: "u5",
								title: "Search works",
								status: "in-progress",
								type: "uat",
							},
						],
					},
					{
						id: "u1",
						title: "Login works",
						status: "in-progress",
						type: "uat",
						notes: "Open the app\n**Then** log in",
					},
					{
						id: "u2",
						title: "Already accepted",
						status: "completed",
						type: "UAT",
					},
					{
						id: "u3",
						title: "Export works",
						status: "blocked",
						type: "uat",
						notes:
							"Click Export\n\n**UAT failed** (2026-10-01): old reason\n\n**UAT failed** (2026-10-09): file is empty",
					},
					{
						id: "u4",
						title: "Not built yet",
						status: "not-started",
						type: "uat",
					},
				],
			},
		],
	},
};

test("pane lists active work and pending UAT; batched Pass is written on Send", async ($, on) => {
	const writes: Record<string, unknown>[] = [];
	on("mcp.call", (_$, e) => {
		if (e.tool === "updateNodes" || e.tool === "updateNodeNotes")
			writes.push({ tool: e.tool, ...e.args });
		const text = answerRR(e);
		return { value: { content: [{ type: "text", text }], isError: false } };
	});
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));
	const prompts: string[] = [];
	on("prompt.submit", (_$, e) => {
		prompts.push(e.text);
		return { text: e.text };
	});
	const stored: Record<string, unknown> = { [STORE_KEY]: saved };
	on("store.get", (_$, e) => ({ value: stored[e.key] }));
	on("store.set", (_$, e) => {
		stored[e.key] = e.value;
		return { value: undefined };
	});

	await $.command.run({ command: "roadraven", args: "" } as never);

	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({
			plugin: "roadraven-hud",
			surface,
			component: "Pane",
			requestId: "roadraven",
			props: { title: "RoadRaven", isFocused: true, bodyColumns: 80 } as never,
		});
		expect(await ui.find({ text: /Wire auth/ })).toBeDefined();
		expect(await ui.find({ text: /auth-worker/ })).toBeDefined();
		expect(await ui.find({ text: /done/ })).toBeDefined();
		expect(await ui.find({ text: /Login works/ })).toBeDefined();
		expect(await ui.find({ text: /Open the app/ })).toBeDefined();
		expect(await ui.find({ text: /Already accepted/ })).toBeUndefined();
		expect(await ui.find({ text: /Not built yet/ })).toBeUndefined();
		expect(
			await ui.find({ text: /◆ awaiting UAT · 1 check\(s\)/ }),
		).toBeDefined();
		expect(
			await ui.find({ text: /1 active · 1 awaiting UAT · 2 UAT · 1 backlog/ }),
		).toBeDefined();
		expect(
			await ui.find({ text: /✗ failed \(2026-10-09\): file is empty/ }),
		).toBeDefined();
		expect(await ui.find({ text: /failed before/ })).toBeUndefined();
		expect(await ui.find({ text: /1 not ready yet/ })).toBeDefined();
		if (surface === "terminal") {
			await ui.press({ key: "notes-u1" });
			expect(await ui.find({ text: /Then\*\* log in/ })).toBeDefined();
			await ui.press({ key: "pass-u1" });
			await ui.press({ key: "fail-u5" });
			await ui.input({ key: "why-u5", text: "button does nothing" });
			expect(
				await ui.find({ type: "Text", text: /button does nothing ✓ saved/ }),
			).toBeDefined();
			expect(writes).toEqual([]);
			await ui.press({ key: "uat-submit" });
			expect(
				await ui.find({
					text: /✓ Sent 2 decision\(s\) at \d\d:\d\d — the orchestrator is on it/,
				}),
			).toBeDefined();
			expect(prompts).toEqual([
				expect.stringContaining("[RoadRaven pane] The user reviewed 2 UAT"),
			]);
		}
	}

	expect(stored[STORE_KEY]).toMatchObject({
		owners: { n1: "a1" },
		seenUat: ["u5", "u1"],
	});
	expect(writes).toEqual([
		{
			tool: "updateNodes",
			expectedRevision: 1,
			updates: [
				{ nodeId: "u5", status: "blocked", metadata: { uat: "fail" } },
				{ nodeId: "u1", status: "completed", metadata: { uat: "pass" } },
			],
		},
		{
			tool: "updateNodeNotes",
			nodeId: "u5",
			mode: "append",
			notes: expect.stringContaining("button does nothing"),
		},
	]);
});

test("a server that isn't connected yet reads as connecting, and Retry asks again", async ($, on) => {
	let asks = 0;
	on("mcp.call", (_$, e) => {
		if (e.tool === "getRoadmap") asks++;
		const text = `$.mcp.call: no connected MCP tool "${e.tool}"`;
		return { value: { content: [{ type: "text", text }], isError: true } };
	});
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));

	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount({
		plugin: "roadraven-hud",
		surface: "terminal",
		component: "Pane",
		requestId: "roadraven",
		props: { title: "RoadRaven", isFocused: true, bodyColumns: 80 } as never,
	});
	expect(await ui.find({ text: /Connecting to RoadRaven…/ })).toBeDefined();
	expect(await ui.find({ text: /no connected MCP tool/ })).toBeUndefined();
	const before = asks;
	await ui.press({ key: "rr-retry" });
	expect(asks).toBeGreaterThan(before);
});

// What RoadRaven answers: getRoadmap leaves notes out on omitNotes; findNodes and getNode carry them.
type N = {
	id: string;
	status?: string;
	type?: string;
	notes?: string;
	children?: N[];
};
const strip = ({ notes: _, children, ...rest }: N): N =>
	children ? { ...rest, children: children.map(strip) } : rest;
const walk = (list: N[]): N[] =>
	list.flatMap((n) => [n, ...walk(n.children ?? [])]);
type Rm = { schema: { nodes: N[] } };
type Q = { tool: string; args: Record<string, unknown> };
const ANSWERS: Record<string, (c: Q, rm: Rm) => unknown> = {
	getRoadmap: (c, rm) =>
		c.args.omitNotes
			? { ...rm, schema: { ...rm.schema, nodes: rm.schema.nodes.map(strip) } }
			: rm,
	findNodes: (c, rm) => ({
		nodes: walk(rm.schema.nodes)
			.filter((n) => n.type === c.args.type)
			.filter((n) => c.args.status === undefined || n.status === c.args.status)
			.map((node) => ({ node, parentId: null })),
	}),
	getNode: (c, rm) => ({
		node: walk(rm.schema.nodes).find((n) => n.id === c.args.nodeId),
	}),
};
function answerRR(c: Q, rm: Rm = roadmap) {
	return JSON.stringify(ANSWERS[c.tool]?.(c, rm) ?? { ok: true });
}

test("a roadmap over Claude Code's MCP output limit reads as too large, with Retry", async ($, on) => {
	on("mcp.call", () => {
		const text =
			"Error: result (65,329 characters across 795 lines) exceeds maximum allowed tokens. Output has been saved to /home/u/.claude/projects/x/tool-results/mcp-roadraven-getRoadmap-1.txt.";
		return { value: { content: [{ type: "text", text }], isError: false } };
	});
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount({
		plugin: "roadraven-hud",
		surface: "terminal",
		component: "Pane",
		requestId: "roadraven",
		props: { title: "RoadRaven", isFocused: true, bodyColumns: 80 } as never,
	});
	expect(await ui.find({ text: /too large for Claude Code/ })).toBeDefined();
	expect(await ui.find({ text: /JSON Parse/ })).toBeUndefined();
	expect(await ui.find({ key: "rr-retry" })).toBeDefined();
});

test("a result_too_large answer reads as too large, not as unreachable", async ($, on) => {
	rig(on, {
		current: () =>
			new Error(
				"Error (result_too_large): The answer is 55,326 characters, over the 40,000-character limit for one tool result. Pass omitNotes: true and hideCompleted: true, or read one branch with rootId and depth.",
			),
	});
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /too large for Claude Code/ })).toBeDefined();
	expect(await ui.find({ text: /Can't reach RoadRaven/ })).toBeUndefined();
});

// --- the write paths ------------------------------------------------------------------------------

type Call = { server: string; tool: string; args: Record<string, unknown> };
// An answer per call: a string is the tool's text, an Error its error text, `hang()` none until ended.
type Answer = (c: Call) => string | Error | Promise<string | Error>;

const answerOk: Answer = (c) => answerRR(c);

function rig(on: On, answer: { current: Answer }) {
	const calls: Call[] = [];
	const opens: unknown[] = [];
	const prompts: string[] = [];
	const toasts: string[] = [];
	const statuses: (string | undefined)[] = [];
	on("mcp.call", async (_$, e) => {
		calls.push({ server: e.server, tool: e.tool, args: e.args });
		const r = await answer.current({
			server: e.server,
			tool: e.tool,
			args: e.args,
		});
		const isError = r instanceof Error;
		const text = isError ? r.message : r;
		return { value: { content: [{ type: "text", text }], isError } };
	});
	on("ui.open", (_$, e) => {
		opens.push(e);
		return { value: { isPlaced: true } };
	});
	on("ui.status", (_$, e) => {
		statuses.push(e.text);
		return { value: undefined };
	});
	on("ui.toast", (_$, e) => {
		toasts.push(e.text);
		return { value: undefined };
	});
	on("prompt.submit", (_$, e) => {
		prompts.push(e.text);
		return { text: e.text };
	});
	mock.store(on);
	const writes = (tool: string) => calls.filter((c) => c.tool === tool);
	return { calls, opens, prompts, statuses, toasts, writes };
}

const PANE_PROPS = {
	plugin: "roadraven-hud",
	surface: "terminal",
	component: "Pane",
	requestId: "roadraven",
	props: { title: "RoadRaven", isFocused: true, bodyColumns: 80 } as never,
} as const;

// A status change, as the app answers it: with the next revision.
const withStatus = (id: string, status: string) => ({
	...JSON.parse(
		JSON.stringify(roadmap).replace(
			new RegExp(`("id":"${id}"[^}]*?"status":")[a-z-]+`),
			`$1${status}`,
		),
	),
	revision: roadmap.revision + 1,
});

test("callRR moves to the second server only when the first isn't connected", async ($, on) => {
	const answer = {
		current: ((c) =>
			c.server === "roadraven"
				? new Error(`$.mcp.call: no connected MCP tool "${c.tool}"`)
				: answerOk(c)) as Answer,
	};
	const r = rig(on, answer);
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect(r.writes("getRoadmap").map((c) => c.server)).toEqual([
		"roadraven",
		"plugin:roadraven:roadraven",
	]);

	r.calls.length = 0;
	answer.current = () =>
		new Error("Error (app_not_running): RoadRaven is not running.");
	const ui = await $.ui.mount(PANE_PROPS);
	await ui.press({ key: "rr-retry" }).catch(() => undefined);
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect(r.calls.every((c) => c.server === "roadraven")).toBe(true);
});

async function markAndSend($: Engine, presses: string[]) {
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount(PANE_PROPS);
	for (const key of presses) await ui.press({ key });
	return ui;
}

test("a double Send writes once", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const ui = await markAndSend($, ["pass-u1"]);
	await Promise.all([
		ui.press({ key: "uat-submit" }),
		ui.press({ key: "uat-submit" }),
	]);
	expect(r.writes("updateNodes")).toHaveLength(1);
	expect(r.prompts).toHaveLength(1);
});

test("Send re-reads the roadmap and skips a node no longer ready", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const ui = await markAndSend($, ["pass-u1", "pass-u5"]);
	const moved = withStatus("u5", "completed");
	answer.current = (c) => answerRR(c, { ...moved, revision: 7 });
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodes").map((c) => c.args)).toEqual([
		{
			expectedRevision: 7,
			updates: [
				{ nodeId: "u1", status: "completed", metadata: { uat: "pass" } },
			],
		},
	]);
	expect(r.writes("updateNodeStatus")).toEqual([]);
	expect(r.prompts[0]).toContain(
		'skipped: "Search works" (u5), no longer ready',
	);
});

test("a failed note still tells the orchestrator what was written, and a retry appends only the rest", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const session = mock.session(on);
	const ui = await markAndSend($, ["fail-u1", "fail-u5"]);
	await ui.input({ key: "why-u1", text: "login hangs" });
	await ui.input({ key: "why-u5", text: "no results" });
	answer.current = (c) =>
		c.tool === "updateNodeNotes" && c.args.nodeId === "u1"
			? new Error("Error (internal): disk full")
			: answerOk(c);
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodes")).toHaveLength(1);
	expect(r.prompts).toEqual([]);
	const told = JSON.stringify(session.appended());
	expect(told).toContain("Login works");
	expect(told).toContain("could not be appended");
	expect(r.toasts.some((t) => /couldn't send UAT decisions/.test(t))).toBe(
		true,
	);

	answer.current = answerOk;
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodeNotes").map((c) => c.args.nodeId)).toEqual([
		"u5",
		"u1",
		"u1",
	]);
	expect(r.prompts).toHaveLength(1);
});

test("Run asks first, and won't start a second agent", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const spawns: unknown[] = [];
	let release: () => void = () => undefined;
	const gate = new Promise<void>((done) => {
		release = done;
	});
	let spawned: () => void = () => undefined;
	const didSpawn = new Promise<void>((done) => {
		spawned = done;
	});
	// A hook can't hand back an agentId (core sets it), so the spawn is held to watch it start.
	on("agent.spawn", async (_$, e) => {
		spawns.push(e);
		spawned();
		await gate;
		return { model: "claude-haiku-5-5" };
	});
	const ui = await markAndSend($, ["backlog-toggle", "run-root"]);
	expect(await ui.find({ text: /Start an agent on Root/ })).toBeDefined();
	expect(r.writes("getNode").map((c) => c.args)).toEqual([{ nodeId: "root" }]);
	expect(await ui.find({ text: /Root brief/ })).toBeDefined();
	expect(await ui.find({ text: /second line/ })).toBeUndefined();
	expect(spawns).toEqual([]);
	const started = ui.press({ key: "run-start-root" });
	await didSpawn;
	expect(await ui.find({ text: /running/ })).toBeDefined();
	await expect(ui.press({ key: "run-root" })).rejects.toBeDefined();
	release();
	await started;
	expect(spawns).toHaveLength(1);
	expect(r.writes("getRoadmap").length).toBeGreaterThan(1);
});

test("the pane opens by itself only once RoadRaven answers with a roadmap", async ($, on) => {
	const clock = mock.clock(on);
	const answer = {
		current: (() =>
			new Error(
				"Error (app_not_running): RoadRaven is not running.",
			)) as Answer,
	};
	const r = rig(on, answer);
	on("command.register", () => ({ value: { command: "roadraven" } }));
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	await $.session.start({
		cwd: "/work",
		surface: "terminal",
		isInteractive: true,
	} as never);
	await clock.advance(8000);
	expect(r.writes("getRoadmap").length).toBeGreaterThan(0);
	expect(r.opens).toEqual([]);
	answer.current = answerOk;
	await clock.advance(4000);
	await clock.advance(4000);
	expect(r.opens).toHaveLength(1);
});

test("polls ask for the tree without notes and fetch UAT notes with findNodes", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect(r.writes("getRoadmap").map((c) => c.args)).toEqual([
		{ omitNotes: true, hideCompleted: true },
	]);
	expect(r.writes("findNodes").map((c) => c.args)).toEqual([
		{ type: "uat", status: "in-progress" },
		{ type: "uat", status: "blocked" },
	]);
});

// Claude Code swaps a tool result over its MCP output limit for a plain-text notice.
const MCP_LIMIT = 20_000;
const overLimit = (text: string) =>
	text.length > MCP_LIMIT
		? `Error: result (${text.length} characters across 1 line) exceeds maximum allowed tokens.`
		: text;

test("accepted UATs with long notes don't push the ready ones' notes over the MCP output limit", async ($, on) => {
	const done = Array.from({ length: 30 }, (_, i) => ({
		id: `done${i}`,
		title: `Accepted ${i}`,
		status: "completed",
		type: "uat",
		notes: "x".repeat(2000),
	}));
	const big = JSON.parse(JSON.stringify(roadmap));
	big.schema.nodes[0].children.push(...done);
	rig(on, { current: (c) => overLimit(answerRR(c, big)) });
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /Open the app/ })).toBeDefined();
	await ui.press({ key: "notes-u1" });
	expect(await ui.find({ text: /Then\*\* log in/ })).toBeDefined();
});

// Notes written to a node, as the app answers it: with the next revision.
const withNodeNotes = (id: string, notes: string) => {
	const next: Rm & { revision: number } = JSON.parse(JSON.stringify(roadmap));
	const node = walk(next.schema.nodes).find((n) => n.id === id);
	if (node) node.notes = notes;
	return { ...next, revision: roadmap.revision + 1 };
};

test("notes written to a UAT after it was created show on the next poll, from any session", async ($, on) => {
	const answer = { current: answerOk };
	rig(on, answer);
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ key: "notes-u5" })).toBeUndefined();
	// Another session or a sub-agent fills the notes: no RoadRaven tool call runs in this one.
	const filled = withNodeNotes("u5", "Search for raven\n**Then** it is found");
	answer.current = (c) => answerRR(c, filled);
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect(await ui.find({ text: /Search for raven/ })).toBeDefined();
	await ui.press({ key: "notes-u5" });
	expect(await ui.find({ text: /Then\*\* it is found/ })).toBeDefined();
});

test("UAT notes are fetched again only when the roadmap revision changes", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	await $.command.run({ command: "roadraven", args: "" } as never);
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect(r.writes("findNodes")).toHaveLength(2); // one call per type spelling, one fetch
	const moved = withStatus("u5", "completed");
	answer.current = (c) => answerRR(c, moved);
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect(r.writes("findNodes")).toHaveLength(4);
});

test("a failing findNodes keeps the last notes drawn and logs once", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const logs: string[] = [];
	on("ui.log", (_$, e) => {
		logs.push(e.text);
		return { value: undefined };
	});
	await $.command.run({ command: "roadraven", args: "" } as never);
	const moved = withStatus("u5", "completed");
	answer.current = (c) =>
		c.tool === "findNodes"
			? new Error("Error (internal): boom")
			: answerRR(c, moved);
	await $.command.run({ command: "roadraven", args: "" } as never);
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect(r.writes("findNodes").length).toBeGreaterThan(2);
	expect(logs.filter((t) => /couldn't fetch UAT notes/.test(t))).toHaveLength(
		1,
	);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /Login works/ })).toBeDefined();
	await ui.press({ key: "notes-u1" });
	expect(await ui.find({ text: /Then\*\* log in/ })).toBeDefined();
});

test("a blocked UAT item waits for a fix: drawn as failed, not offered for Pass", async ($, on) => {
	rig(on, { current: answerOk });
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /Export works/ })).toBeDefined();
	expect(await ui.find({ text: /failed, waiting for a fix/ })).toBeDefined();
	expect(
		await ui.find({ text: /✗ failed \(2026-10-09\): file is empty/ }),
	).toBeDefined();
	expect(await ui.find({ key: "pass-u3" })).toBeUndefined();
	expect(await ui.find({ key: "fail-u3" })).toBeUndefined();
	expect(await ui.find({ key: "pass-u1" })).toBeDefined();
});

test("a UAT item sent back for a fix toasts again when it is ready for a re-test", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const run = () => $.command.run({ command: "roadraven", args: "" } as never);
	await run();
	expect(r.toasts.filter((t) => /UAT/.test(t))).toHaveLength(1);
	const failed = withStatus("u1", "blocked");
	answer.current = (c) => answerRR(c, failed);
	await run();
	answer.current = answerOk;
	await run();
	expect(r.toasts.filter((t) => /UAT ready: Login works/.test(t))).toHaveLength(
		1,
	);
	expect(r.toasts.filter((t) => /UAT/.test(t))).toHaveLength(2);
});

test("a node linked before RoadRaven first answers keeps its owner when the file's attribution loads", async ($, on) => {
	const answer = {
		current: (() =>
			new Error(
				"Error (app_not_running): RoadRaven is not running.",
			)) as Answer,
	};
	rig(on, answer);
	on("tool.call", () => ({ result: { content: [] } }) as never);
	on("agent.spawn", () => ({ model: "claude-haiku-5-5", agentId: "z1" }));
	await $.command.run({ command: "roadraven", args: "" } as never);
	await $.agent.spawn({
		prompt: "p",
		description: "early worker",
		name: "early-worker",
		subagentType: "general-purpose",
		parentModel: "claude-opus-5-5",
		tool_use_id: "t1",
	} as never);
	await $.tool.call({
		tool: "mcp__roadraven__updateNodeStatus",
		tool_use_id: "t2",
		agentId: "z1",
		nodeId: "n1",
		status: "in-progress",
	} as never);
	answer.current = answerOk;
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /early-worker/ })).toBeDefined();
	expect(await ui.find({ text: /auth-worker/ })).toBeUndefined();
});

test("owners of nodes no longer in the tree are dropped", async ($, on) => {
	const stored: Record<string, unknown> = {
		[STORE_KEY]: { ...saved, owners: { n1: "a1", gone: "a1" } },
	};
	on("mcp.call", (_$, e) => {
		const text = answerRR(e);
		return { value: { content: [{ type: "text", text }], isError: false } };
	});
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));
	on("ui.toast", () => ({ value: undefined }));
	on("store.get", (_$, e) => ({ value: stored[e.key] }));
	on("store.set", (_$, e) => {
		stored[e.key] = e.value;
		return { value: undefined };
	});
	await $.command.run({ command: "roadraven", args: "" } as never);
	expect((stored[STORE_KEY] as { owners: unknown }).owners).toEqual({
		n1: "a1",
	});
});

// The app's settings folder on each platform, and the environment that names it.
const APP_DIRS: { dir: string; env: Record<string, string> }[] = [
	{
		dir: "C:/Users/u/AppData/Local/RoadRaven",
		env: {
			LOCALAPPDATA: "C:/Users/u/AppData/Local",
			USERPROFILE: "C:/Users/u",
		},
	},
	{
		dir: "/Users/u/Library/Application Support/RoadRaven",
		env: { HOME: "/Users/u" },
	},
	{ dir: "/home/u/.config/RoadRaven", env: { HOME: "/home/u" } },
	{ dir: "/xdg/RoadRaven", env: { HOME: "/home/u", XDG_CONFIG_HOME: "/xdg" } },
];

for (const { dir, env } of APP_DIRS)
	test(`follow-app reads the app's theme from ${dir}`, async ($, on) => {
		rig(on, { current: answerOk });
		mock.env(on, env);
		// The engine hands hooks host paths: on a POSIX host it roots C:/... at the plugin, on Windows
		// it resolves each path with backslashes. So paths are compared by their end, in `/` form.
		const endsWith = (path: string, end: string) =>
			path.replaceAll("\\", "/").endsWith(end);
		on("fs.exists", (_$, e) => ({ value: endsWith(e.path, dir) }));
		on("fs.read", (_$, e) => {
			if (endsWith(e.path, `${dir}/settings.json`))
				return { value: JSON.stringify({ theme: "probe" }) };
			if (endsWith(e.path, `${dir}/themes/probe.json`))
				return {
					value: JSON.stringify({ meta: { name: "Probe" }, colors: {} }),
				};
			return { deny: "no such file" };
		});
		await $.command.run({ command: "roadraven", args: "" } as never);
		const ui = await $.ui.mount(PANE_PROPS);
		expect(await ui.find({ text: /· Probe/ })).toBeDefined();
	});

test("↗ on an active, a UAT and a backlog row shows that node in RoadRaven", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const ui = await markAndSend($, ["backlog-toggle"]);
	for (const id of ["n1", "u1", "root"]) await ui.press({ key: `goto-${id}` });
	expect(r.writes("revealNode").map((c) => c.args)).toEqual([
		{ nodeId: "n1" },
		{ nodeId: "u1" },
		{ nodeId: "root" },
	]);
	expect(r.toasts).toEqual([expect.stringContaining("UAT items ready")]);
});

test("↗ against a plugin without revealNode says to update the plugin", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const ui = await markAndSend($, []);
	answer.current = (c) =>
		c.tool === "revealNode"
			? new Error(`$.mcp.call: no connected MCP tool "${c.tool}"`)
			: answerOk(c);
	await ui.press({ key: "goto-n1" });
	expect(r.toasts.at(-1)).toMatch(/update the RoadRaven plugin/);
	expect(await ui.find({ text: /Connecting to RoadRaven/ })).toBeUndefined();
});

test("↗ against an app without revealNode says to update the app", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const ui = await markAndSend($, []);
	for (const text of [
		"Error (unknown_tool): Unknown agent tool: 'revealNode'. Update the plugin to a version that matches the app.",
		"Error (version_mismatch): revealNode needs app >= 0.9.0; app is older than 0.9.3, plugin is 0.9.3.",
	]) {
		answer.current = (c) =>
			c.tool === "revealNode" ? new Error(text) : answerOk(c);
		await ui.press({ key: "goto-n1" });
		expect(r.toasts.at(-1)).toMatch(/Go to app needs a newer app/);
		r.toasts.length = 0;
	}
});

test("Next marks a not-started node next and tells the session", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const session = mock.session(on);
	await markAndSend($, ["backlog-toggle", "next-root"]);
	expect(r.writes("updateNodes").map((c) => c.args)).toEqual([
		{
			expectedRevision: 1,
			updates: [{ nodeId: "root", metadata: { priority: "next" } }],
		},
	]);
	expect(JSON.stringify(session.appended())).toContain("prioritise node");
	expect(r.toasts).toContain("RoadRaven · Root marked next");
});

test("Next on a node that has started writes nothing and says so", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const ui = await markAndSend($, ["backlog-toggle"]);
	const moved = withStatus("root", "in-progress");
	answer.current = (c) => answerRR(c, moved);
	await ui.press({ key: "next-root" });
	expect(r.writes("updateNodes")).toEqual([]);
	expect(r.toasts).toContain(
		"RoadRaven · Root is no longer open; nothing done",
	);
});

test("Run that the session refuses starts nothing and says why", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const session = mock.session(on);
	on("agent.spawn", () => ({ deny: "agents are off here" }));
	await markAndSend($, ["backlog-toggle", "run-root", "run-start-root"]);
	expect(r.toasts).toContain(
		"RoadRaven · could not start an agent: agents are off here",
	);
	expect(session.appended()).toEqual([]);
});

test("Run on a node that has started since the confirm starts nothing", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const spawns: unknown[] = [];
	on("agent.spawn", (_$, e) => {
		spawns.push(e);
		return { deny: "unexpected" };
	});
	const ui = await markAndSend($, ["backlog-toggle", "run-root"]);
	const moved = withStatus("root", "in-progress");
	answer.current = (c) => answerRR(c, moved);
	await ui.press({ key: "run-start-root" });
	expect(spawns).toEqual([]);
	expect(r.toasts).toContain(
		"RoadRaven · Root is no longer open; nothing done",
	);
});

test("each roadmap file brings its own attribution back, and saves under its own key", async ($, on) => {
	const OTHER = "/work/other.json";
	const otherKey = `attribution:${OTHER}`;
	const stored: Record<string, unknown> = {
		[STORE_KEY]: saved,
		[otherKey]: {
			agents: { b1: { ...saved.agents.a1, id: "b1", label: "other-worker" } },
			owners: { n1: "b1" },
			seenUat: [],
		},
	};
	const other = { ...roadmap, filePath: OTHER };
	let rm = roadmap;
	on("mcp.call", (_$, e) => {
		const text = answerRR(e, rm);
		return { value: { content: [{ type: "text", text }], isError: false } };
	});
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));
	on("ui.toast", () => ({ value: undefined }));
	on("store.get", (_$, e) => ({ value: stored[e.key] }));
	on("store.set", (_$, e) => {
		stored[e.key] = e.value;
		return { value: undefined };
	});
	const open = () => $.command.run({ command: "roadraven", args: "" } as never);

	await open();
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /auth-worker/ })).toBeDefined();
	rm = other;
	await open();
	expect(await ui.find({ text: /other-worker/ })).toBeDefined();
	expect(await ui.find({ text: /auth-worker/ })).toBeUndefined();
	expect(stored[otherKey]).toMatchObject({
		owners: { n1: "b1" },
		seenUat: ["u5", "u1"],
	});
	rm = roadmap;
	await open();
	expect(await ui.find({ text: /auth-worker/ })).toBeDefined();
	expect(stored[STORE_KEY]).toMatchObject({
		owners: { n1: "a1" },
		seenUat: ["u5", "u1"],
	});
});

test("an untitled roadmap leaves the previous file's saved attribution alone", async ($, on) => {
	const stored: Record<string, unknown> = { [STORE_KEY]: saved };
	// The app answers an untitled roadmap with no file path.
	const untitled = {
		revision: 9,
		filePath: null,
		isUntitled: true,
		schema: { nodes: [{ id: "x", title: "Scratch", status: "not-started" }] },
	};
	let rm: Rm = roadmap;
	on("mcp.call", (_$, e) => {
		const text = answerRR(e, rm);
		return { value: { content: [{ type: "text", text }], isError: false } };
	});
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));
	const toasts: string[] = [];
	on("ui.toast", (_$, e) => {
		toasts.push(e.text);
		return { value: undefined };
	});
	on("store.get", (_$, e) => ({ value: stored[e.key] }));
	on("store.set", (_$, e) => {
		stored[e.key] = e.value;
		return { value: undefined };
	});
	const open = () => $.command.run({ command: "roadraven", args: "" } as never);

	await open();
	const ofA = JSON.stringify(stored[STORE_KEY]);
	rm = untitled;
	await open();
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /Scratch/ })).toBeDefined();
	expect(JSON.stringify(stored[STORE_KEY])).toBe(ofA);
	rm = roadmap;
	await open();
	expect(JSON.stringify(stored[STORE_KEY])).toBe(ofA);
	expect(await ui.find({ text: /auth-worker/ })).toBeDefined();
	expect(toasts.filter((t) => /UAT/.test(t))).toHaveLength(1);
});

// The test environment has timers; its typings (no DOM lib) do not name them.
const later = (
	globalThis as unknown as {
		setTimeout: (fn: () => void, ms: number) => void;
	}
).setTimeout;

test("refreshes run one at a time; one asked for meanwhile runs once after", async ($, on) => {
	let inFlight = 0;
	let most = 0;
	let reads = 0;
	let release: () => void = () => undefined;
	const gate = new Promise<void>((done) => {
		release = done;
	});
	on("mcp.call", async (_$, e) => {
		if (e.tool === "getRoadmap") {
			reads++;
			inFlight++;
			most = Math.max(most, inFlight);
			await gate;
			inFlight--;
		}
		const text = answerRR(e);
		return { value: { content: [{ type: "text", text }], isError: false } };
	});
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));
	on("ui.toast", () => ({ value: undefined }));
	mock.store(on);
	const run = () => $.command.run({ command: "roadraven", args: "" } as never);
	const first = run();
	const more = [run(), run()];
	// Long enough for every refresh asked for to reach getRoadmap if nothing holds it back.
	await new Promise<void>((done) => later(done, 50));
	release();
	await Promise.all([first, ...more]);
	expect(most).toBe(1);
	expect(reads).toBe(2);
});

// A reload (a theme change, /reload-plugins, a respawned hooks worker) drops the old environment and
// cancels its waits, so work it had in flight never settles; the kit has no reload, so a wait that
// stays open stands in for the cancelled one, and the fresh load's session.start is raised again.
// The kit cuts a hook's wait after ten seconds of real time, and the mod's late answer then lands in
// whichever test is running: a test ends its open wait (`end`) and awaits what it held before returning.
function hang<T>() {
	let reached: () => void = () => undefined;
	let end: (value: T) => void = () => undefined;
	const isReached = new Promise<void>((done) => {
		reached = done;
	});
	const ended = new Promise<T>((done) => {
		end = done;
	});
	const wait = () => {
		reached();
		return ended;
	};
	return { wait, isReached, end };
}

function sessions($: Engine, on: On) {
	mock.clock(on);
	on("command.register", () => ({ value: { command: "roadraven" } }));
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	return () =>
		$.session.start({
			cwd: "/work",
			surface: "terminal",
			isInteractive: true,
		} as never);
}

test("a session start clears a refresh the previous load left in flight", async ($, on) => {
	const stall = hang<string>();
	const answer = { current: (() => stall.wait()) as Answer };
	const r = rig(on, answer);
	const start = sessions($, on);
	const cancelled = $.command.run({ command: "roadraven", args: "" } as never);
	await stall.isReached;
	answer.current = answerOk;
	await start();
	for (let i = 0; i < 3; i++)
		await $.command.run({ command: "roadraven", args: "" } as never);
	expect(r.writes("getRoadmap").length).toBeGreaterThan(1);
	stall.end(answerRR({ tool: "getRoadmap", args: {} }));
	await cancelled;
});

test("a session start clears a Send the previous load left in flight", async ($, on) => {
	const stall = hang<string>();
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const start = sessions($, on);
	const ui = await markAndSend($, ["pass-u1"]);
	answer.current = (c) =>
		c.tool === "updateNodes" ? stall.wait() : answerOk(c);
	const cancelled = ui.press({ key: "uat-submit" });
	await stall.isReached;
	answer.current = answerOk;
	await start();
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodes")).toHaveLength(2);
	stall.end(answerRR({ tool: "updateNodes", args: {} }));
	await cancelled;
});

test("a session start clears a Run the previous load left in flight", async ($, on) => {
	const stall = hang<{ deny: string }>();
	rig(on, { current: answerOk });
	const start = sessions($, on);
	const spawns: unknown[] = [];
	on("agent.spawn", (_$, e) => {
		spawns.push(e);
		return spawns.length === 1 ? stall.wait() : { deny: "refused" };
	});
	const ui = await markAndSend($, ["backlog-toggle", "run-root"]);
	const cancelled = ui.press({ key: "run-start-root" });
	await stall.isReached;
	await start();
	await ui.press({ key: "run-root" });
	await ui.press({ key: "run-start-root" });
	expect(spawns).toHaveLength(2);
	stall.end({ deny: "refused" });
	await cancelled;
});

test("an unchanged file and revision skips the snapshot work", async ($, on) => {
	const answer = { current: answerOk };
	const r = rig(on, answer);
	const run = () => $.command.run({ command: "roadraven", args: "" } as never);
	await run();
	await run();
	await run();
	expect(r.statuses.filter((t) => t !== undefined)).toHaveLength(1);
	const moved = withStatus("n1", "completed");
	answer.current = (c) => answerRR(c, moved);
	await run();
	expect(r.statuses.filter((t) => t !== undefined)).toHaveLength(2);
});

test("a Pass shows a note field; its note is appended and sent to the orchestrator", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const ui = await markAndSend($, []);
	expect(await ui.find({ key: "why-u1" })).toBeUndefined();
	await ui.press({ key: "pass-u1" });
	expect((await ui.find({ key: "why-u1" }))?.props.placeholder).toBe(
		CHOICE.pass.placeholder,
	);
	await ui.input({ key: "why-u1", text: "worked, but slow" });
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodeNotes").map((c) => c.args)).toEqual([
		{
			nodeId: "u1",
			mode: "append",
			notes: expect.stringMatching(
				/^\*\*UAT passed\*\* \(\d{4}-\d\d-\d\d\): worked, but slow$/,
			),
		},
	]);
	expect(r.prompts[0]).toContain('PASS: "Login works" (u1) — worked, but slow');
});

test("Pass then Fail keeps the typed note and writes it as the fail line", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const ui = await markAndSend($, ["pass-u1"]);
	await ui.input({ key: "why-u1", text: "login hangs" });
	await ui.press({ key: "fail-u1" });
	expect((await ui.find({ key: "why-u1" }))?.props.placeholder).toBe(
		CHOICE.fail.placeholder,
	);
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodeNotes").map((c) => c.args.notes)).toEqual([
		expect.stringMatching(
			/^\*\*UAT failed\*\* \(\d{4}-\d\d-\d\d\): login hangs$/,
		),
	]);
	expect(r.prompts[0]).toContain('FAIL: "Login works" (u1) — login hangs');
});

test("a Pass without a note appends nothing to the node's notes", async ($, on) => {
	const r = rig(on, { current: answerOk });
	const ui = await markAndSend($, ["pass-u1"]);
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodes")).toHaveLength(1);
	expect(r.writes("updateNodeNotes")).toEqual([]);
});

// --- the raven mark and the progress bars -------------------------------------------------------

const SURFACES = ["terminal", "desktop"] as const;
const paneOn = (surface: (typeof SURFACES)[number], bodyColumns = 80) => ({
	...PANE_PROPS,
	surface,
	props: { title: "RoadRaven", isFocused: true, bodyColumns } as never,
});
type PaneUi = Mounted<(typeof SURFACES)[number], "Pane">;
const open = ($: Engine) =>
	$.command.run({ command: "roadraven", args: "" } as never);

test("the header holds the raven mark: animated by default, livelier while an agent runs", async ($, on) => {
	rig(on, { current: answerOk });
	on("agent.spawn", () => ({ model: "claude-haiku-5-5", agentId: "z1" }));
	await open($);
	const uis: PaneUi[] = [];
	for (const surface of SURFACES) {
		const ui = await $.ui.mount(paneOn(surface));
		uis.push(ui);
		expect((await ui.find({ key: MARK_KEY }))?.props.props).toMatchObject({
			still: false,
			mode: MARK_MODE.IDLE,
		});
		const seen = new Set<string>();
		for (let t = 0; t < MARK_CYCLE_MS.idle; t += MARK_TICK_MS) {
			seen.add(JSON.stringify(await ui.drawn({ in: MARK_KEY })));
			await ui.advance(MARK_TICK_MS);
		}
		expect(seen.size).toBeGreaterThan(1);
	}
	await $.agent.spawn({
		prompt: "p",
		description: "worker",
		name: "worker",
		subagentType: "general-purpose",
		parentModel: "claude-opus-5-5",
		tool_use_id: "t1",
	} as never);
	for (const ui of uis)
		expect((await ui.find({ key: MARK_KEY }))?.props.props).toMatchObject({
			still: false,
			mode: MARK_MODE.BUSY,
		});
});

for (const setting of ["prefersReducedMotion", "axScreenReader"] as const)
	test(`${setting} draws the mark as one still frame`, async ($, on) => {
		rig(on, { current: answerOk });
		const start = sessions($, on);
		on("settings.read", () => ({ value: { [setting]: true } }));
		await start();
		await open($);
		for (const surface of SURFACES) {
			const ui = await $.ui.mount(paneOn(surface));
			expect((await ui.find({ key: MARK_KEY }))?.props.props).toMatchObject({
				still: true,
			});
			const before = JSON.stringify(await ui.drawn({ in: MARK_KEY }));
			for (let t = 0; t < MARK_CYCLE_MS.idle; t += MARK_TICK_MS) {
				await ui.advance(MARK_TICK_MS);
				expect(JSON.stringify(await ui.drawn({ in: MARK_KEY }))).toBe(before);
			}
		}
	});

test(`the mark hides below ${MARK_MIN_COLUMNS} columns rather than wrapping`, async ($, on) => {
	rig(on, { current: answerOk });
	await open($);
	for (const surface of SURFACES) {
		const ui = await $.ui.mount(paneOn(surface, MARK_MIN_COLUMNS - 1));
		expect(await ui.find({ key: MARK_KEY })).toBeUndefined();
		expect(await ui.find({ text: /RoadRaven/ })).toBeDefined();
		expect(await ui.find({ text: /1 active · 1 awaiting UAT/ })).toBeDefined();
		await ui.redraw(paneOn(surface, MARK_MIN_COLUMNS).props);
		expect(await ui.find({ key: MARK_KEY })).toBeDefined();
		expect(await ui.find({ text: /1 active · 1 awaiting UAT/ })).toBeDefined();
	}
});

const barText = async (ui: PaneUi) =>
	(await ui.find({ in: barKey("p1"), type: "Text" }))?.text;

// With hideCompleted the server sends a fully completed child as a stub: no children, a childCount.
test("completed children sent as stubs still count toward the bar", async ($, on) => {
	const stub = (id: string) => ({
		id,
		title: id,
		status: "completed",
		type: "task",
		childCount: 3,
	});
	const tree = JSON.parse(JSON.stringify(roadmap));
	const p1 = walk(tree.schema.nodes).find((n) => n.id === "p1");
	if (p1)
		p1.children = [
			stub("s1"),
			stub("s2"),
			...(p1.children ?? []).filter((c) => c.status !== "completed"),
		];
	rig(on, { current: (c) => answerRR(c, tree) });
	await open($);
	for (const surface of SURFACES) {
		const ui = await $.ui.mount(paneOn(surface));
		expect(await barText(ui)).toMatch(/ 2\/3$/);
	}
});

test("an active node with children shows its progress bar; a leaf shows none", async ($, on) => {
	rig(on, { current: answerOk });
	await open($);
	for (const surface of SURFACES) {
		const ui = await $.ui.mount(paneOn(surface));
		expect(await barText(ui)).toBe("██████░░░░░░  50%  1/2");
		expect(await ui.find({ key: barKey("n1") })).toBeUndefined();
	}
});

// The pane drawn on both surfaces with p1 at 1/2, then u5 completed: p1 is 2/2.
async function completeP1($: Engine, on: On, isStill: boolean) {
	const answer = { current: answerOk };
	rig(on, answer);
	const start = sessions($, on);
	on("settings.read", () => ({ value: { prefersReducedMotion: isStill } }));
	await start();
	await open($);
	const uis: PaneUi[] = [];
	for (const surface of SURFACES) uis.push(await $.ui.mount(paneOn(surface)));
	const done = withStatus("u5", "completed");
	answer.current = (c) => answerRR(c, done);
	await open($);
	return uis;
}

const FULL_BAR = "████████████ 100%  2/2";
const fullCells = async (ui: PaneUi) =>
	[...((await barText(ui)) ?? "")].filter((ch) => ch === "█").length;

test(`a new done count eases the bar over ${EASE_MS} ms`, async ($, on) => {
	for (const ui of await completeP1($, on, false)) {
		expect(await barText(ui)).toBe("██████░░░░░░ 100%  2/2");
		await ui.advance(EASE_MS / 2);
		expect(await fullCells(ui)).toBeGreaterThan(6);
		expect(await fullCells(ui)).toBeLessThan(12);
		await ui.advance(EASE_MS);
		expect(await barText(ui)).toBe(FULL_BAR);
	}
});

test("a new done count jumps the bar under reduced motion", async ($, on) => {
	for (const ui of await completeP1($, on, true))
		expect(await barText(ui)).toBe(FULL_BAR);
});

// --- the opt-in raven spinner -------------------------------------------------------------------

const spinnerOn = (
	surface: (typeof SURFACES)[number],
	props: { word?: string; suffix?: string; mode?: string } = {},
) => ({
	plugin: "roadraven-hud",
	surface,
	component: "Spinner",
	requestId: "main",
	props: {
		word: "Sauteing",
		message: null,
		suffix: "…",
		mode: "thinking",
		...props,
	} as never,
});

// What the engine would draw: the props the plugins above it left in place.
function spinnerSeen(on: On) {
	const seen: Record<string, unknown>[] = [];
	on("ui.render", { component: "Spinner" }, (_$, e) => {
		seen.push({ ...e.props });
		return { type: "Text", props: {}, children: [] } as never;
	});
	return seen;
}

for (const surface of SURFACES) {
	test(
		`spinner classic leaves the props untouched on ${surface}`,
		{ options: { spinner: SPINNER.CLASSIC } },
		async ($, on) => {
			rig(on, { current: answerOk });
			const seen = spinnerSeen(on);
			await open($);
			await $.ui.mount(spinnerOn(surface));
			expect(seen.at(-1)).toEqual({
				word: "Sauteing",
				message: null,
				suffix: "…",
				mode: "thinking",
			});
		},
	);

	test(`spinner defaults to classic on ${surface}`, async ($, on) => {
		rig(on, { current: answerOk });
		const seen = spinnerSeen(on);
		await open($);
		await $.ui.mount(spinnerOn(surface));
		expect(seen.at(-1)?.word).toBe("Sauteing");
	});

	test(
		`spinner raven names the active node on ${surface}`,
		{ options: { spinner: SPINNER.RAVEN } },
		async ($, on) => {
			rig(on, { current: answerOk });
			const seen = spinnerSeen(on);
			await open($);
			await $.ui.mount(spinnerOn(surface, { mode: "tool-use" }));
			expect(seen.at(-1)).toMatchObject({
				word: SPINNER_VERBS["tool-use"],
				message: null,
				mode: "tool-use",
				suffix: "… · RR ▸ Wire auth",
			});
		},
	);

	test(
		`spinner raven keeps another mod's suffix on ${surface}`,
		{ options: { spinner: SPINNER.RAVEN } },
		async ($, on) => {
			rig(on, { current: answerOk });
			const seen = spinnerSeen(on);
			await open($);
			await $.ui.mount(spinnerOn(surface, { suffix: "… [other]" }));
			expect(String(seen.at(-1)?.suffix)).toBe("… [other] · RR ▸ Wire auth");
		},
	);

	test(
		`spinner raven truncates a long title on ${surface}`,
		{ options: { spinner: SPINNER.RAVEN } },
		async ($, on) => {
			const long = "A".repeat(TITLE_MAX + 20);
			const rm = JSON.parse(JSON.stringify(roadmap).replace("Wire auth", long));
			rig(on, { current: (c) => answerRR(c, rm) });
			const seen = spinnerSeen(on);
			await open($);
			await $.ui.mount(spinnerOn(surface));
			expect(String(seen.at(-1)?.suffix)).toBe(
				`… · RR ▸ ${"A".repeat(TITLE_MAX - 1)}…`,
			);
		},
	);

	test(
		`spinner raven with no active node says only RR on ${surface}`,
		{ options: { spinner: SPINNER.RAVEN } },
		async ($, on) => {
			const rm = JSON.parse(
				JSON.stringify(roadmap).replaceAll('"in-progress"', '"completed"'),
			);
			rig(on, { current: (c) => answerRR(c, rm) });
			const seen = spinnerSeen(on);
			await open($);
			await $.ui.mount(spinnerOn(surface));
			expect(seen.at(-1)?.suffix).toBe("… · RR");
		},
	);

	test(
		`spinner raven offline leaves the props untouched on ${surface}`,
		{ options: { spinner: SPINNER.RAVEN } },
		async ($, on) => {
			rig(on, {
				current: () =>
					new Error("Error (app_not_running): RoadRaven is not running."),
			});
			const seen = spinnerSeen(on);
			await open($).catch(() => undefined);
			await $.ui.mount(spinnerOn(surface));
			expect(seen.at(-1)).toEqual({
				word: "Sauteing",
				message: null,
				suffix: "…",
				mode: "thinking",
			});
		},
	);
}

// --- the brief's node marker: H1, H3, H5 --------------------------------------------------------

const spawnAgent = (
	$: Engine,
	prompt: string,
	more: Record<string, unknown> = {},
) =>
	$.agent.spawn({
		prompt,
		description: "build step",
		name: "marked-worker",
		subagentType: "general-purpose",
		parentModel: "claude-opus-5-5",
		tool_use_id: "t1",
		...more,
	} as never);

// A tool call the session makes; agentId absent: the orchestrator's.
const callTool = ($: Engine, tool: string, args: Record<string, unknown>) =>
	$.tool.call({
		tool: `mcp__roadraven__${tool}`,
		tool_use_id: "t9",
		...args,
	} as never);

// The real server's answer for an id it doesn't have.
const answerKnown: Answer = (c) =>
	c.tool === "getNode" &&
	!walk(roadmap.schema.nodes).some((n) => n.id === c.args.nodeId)
		? new Error(`Error (node_not_found): Node ${c.args.nodeId} not found`)
		: answerOk(c);

// A run of agent z1 ends, as core raises it.
const finishRun = ($: Engine) =>
	$.turn.complete({
		agentId: "z1",
		reason: "answer",
		answer: "done",
		durationMs: 1,
		isAborted: false,
		turnId: "turn-1",
	} as never);

function markerRig(
	on: On,
	answer: { current: Answer } = { current: answerKnown },
) {
	const r = rig(on, answer);
	const session = mock.session(on);
	on("agent.spawn", () => ({ model: "claude-haiku-5-5", agentId: "z1" }));
	on("tool.call", () => ({ result: { content: [] } }) as never);
	on("turn.complete", (_$, e) => ({ text: e.answer }));
	return { ...r, session };
}

test("a brief naming its node puts the agent on that node, though it never calls RoadRaven", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `Build the login form.\n${NODE_MARKER} n1\nReport back.`);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /marked-worker/ })).toBeDefined();
	expect(await ui.find({ text: /no agent/ })).toBeUndefined();
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeUndefined();
	expect(r.session.appended()).toEqual([]);
	expect(r.writes("getNode")).toEqual([]);
});

test("a brief marked none (reason) is not counted as without a node, and shows its reason", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `Review the diff.\n${NODE_MARKER} none (review only)`);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeUndefined();
	expect(await ui.find({ text: /no node by decision: 1/ })).toBeDefined();
	expect(await ui.find({ text: /review only/ })).toBeDefined();
	expect(r.session.appended()).toEqual([]);
});

test("the orchestrator setting a status on a node a running agent owns leaves the agent as owner", async ($, on) => {
	markerRig(on);
	await open($);
	await spawnAgent($, "No marker: the agent links itself.");
	await callTool($, "updateNodeStatus", {
		agentId: "z1",
		nodeId: "n1",
		status: "in-progress",
	});
	await callTool($, "updateNodeStatus", {
		nodeId: "n1",
		status: "in-progress",
	});
	await callTool($, "updateNodes", {
		updates: [{ nodeId: "n1", status: "in-progress" }],
	});
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /marked-worker/ })).toBeDefined();
	expect(await ui.find({ text: /main session/ })).toBeUndefined();
});

test("once the owner is done, the orchestrator's status write takes the node", async ($, on) => {
	markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await finishRun($);
	await callTool($, "updateNodeStatus", {
		nodeId: "n1",
		status: "in-progress",
	});
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /main session/ })).toBeDefined();
});

test("a resumed agent keeps its node and its decision, and needs no marker", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await finishRun($);
	await spawnAgent($, "Carry on.", { resume: { agentId: "z1" } });
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /marked-worker/ })).toBeDefined();
	expect(await ui.find({ text: /no agent/ })).toBeUndefined();
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeUndefined();
	// The first run ended with n1 untouched (H4); nothing else is said.
	expect(
		textsOf(r.session.appended()).filter((t) => !UNTOUCHED.test(t)),
	).toEqual([]);
});

test("a resumed none (reason) agent stays out of the warning", async ($, on) => {
	markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} none (lookup)`);
	await finishRun($);
	await spawnAgent($, "Carry on.", { resume: { agentId: "z1" } });
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeUndefined();
	expect(await ui.find({ text: /no node by decision: 1/ })).toBeDefined();
});

test("a marker naming a node not in the roadmap tells the orchestrator once, as context, and the agent stays loose", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} ghost`);
	const rows = r.session.appended();
	expect(rows).toHaveLength(1);
	expect(rows[0]?.agentId).toBeUndefined();
	expect(rows[0]?.message).toMatchObject({ type: "user" });
	expect(JSON.stringify(rows[0]?.message)).toContain(
		"node ghost not in the open roadmap",
	);
	expect(r.prompts).toEqual([]);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeDefined();
});

test("a marker naming a node created since the last poll still links the agent", async ($, on) => {
	const grown = JSON.parse(JSON.stringify(roadmap));
	grown.schema.nodes[0].children.push({
		id: "fresh",
		title: "Fresh step",
		status: "in-progress",
	});
	const answer = {
		current: ((c) =>
			c.tool === "getNode" ? answerRR(c, grown) : answerKnown(c)) as Answer,
	};
	const r = markerRig(on, answer);
	await open($);
	await spawnAgent($, `${NODE_MARKER} fresh`);
	answer.current = (c) => answerRR(c, { ...grown, revision: 2 });
	await open($);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /Fresh step/ })).toBeDefined();
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeUndefined();
	expect(r.session.appended()).toEqual([]);
});

test("no marker: no note, no link, the agent is counted without a node", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, "Find where the parser lives.");
	expect(r.session.appended()).toEqual([]);
	expect(r.writes("getNode")).toEqual([]);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeDefined();
	expect(await ui.find({ text: /no agent/ })).toBeDefined();
});

test("RoadRaven closed: a spawn with a marker makes no call, no note and no error", async ($, on) => {
	const r = markerRig(on, {
		current: () =>
			new Error("Error (app_not_running): RoadRaven is not running."),
	});
	await open($).catch(() => undefined);
	const before = r.calls.length;
	for (const prompt of [`${NODE_MARKER} n1`, `${NODE_MARKER} ghost`])
		expect(await spawnAgent($, prompt)).toMatchObject({ agentId: "z1" });
	expect(r.calls.length).toBe(before);
	expect(r.session.appended()).toEqual([]);
});

// --- scope and silence: hk-scope ----------------------------------------------------------------

// The session runs in /work/app; /work/plan.roadraven.json is this project's, /other's is not.
const OTHER_FILE = "/other/plan.roadraven.json";
const elsewhere = { ...roadmap, filePath: OTHER_FILE };
const answerElsewhere: Answer = (c) =>
	c.tool === "getRoadmap"
		? JSON.stringify(ANSWERS.getRoadmap?.(c, elsewhere))
		: answerKnown(c);
const answerClosed: Answer = () =>
	new Error("Error (app_not_running): RoadRaven is not running.");

function scopeRig(on: On, answer: Answer) {
	const r = markerRig(on, { current: answer });
	on("session.root", () => ({ value: "/work/app" }));
	on("session.cwd", () => ({ value: "/work/app" }));
	const logs: string[] = [];
	on("ui.log", (_$, e) => {
		logs.push(String((e as { text?: unknown }).text ?? e));
		return { value: undefined };
	});
	return { ...r, logs };
}

// 50 spawns (marker n1, marker ghost, none), 500 RoadRaven tool calls, 50 finished runs.
async function burst($: Engine) {
	for (let i = 0; i < 50; i++) {
		const prompt =
			[`${NODE_MARKER} n1`, `${NODE_MARKER} ghost`, "no marker"][i % 3] ?? "";
		expect(await spawnAgent($, prompt)).toMatchObject({ agentId: "z1" });
		await finishRun($);
	}
	for (let i = 0; i < 500; i++)
		await callTool($, "updateNodeStatus", {
			agentId: "z1",
			nodeId: "n1",
			status: "in-progress",
		});
}

test("another project's roadmap: the pane names it in one quiet line and draws none of its nodes", async ($, on) => {
	scopeRig(on, answerElsewhere);
	await open($);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(
		await ui.find({ text: /\/other\/plan\.roadraven\.json/ }),
	).toBeDefined();
	expect(await ui.find({ text: /Wire auth/ })).toBeUndefined();
	expect(await ui.find({ text: /Login works/ })).toBeUndefined();
	expect(await ui.find({ text: /BACKLOG/ })).toBeUndefined();
});

test("another project's roadmap: a spawn with a marker links nothing, notes nothing and calls nothing", async ($, on) => {
	const answer = { current: answerElsewhere };
	const r = scopeRig(on, (c) => answer.current(c));
	await open($);
	const before = r.calls.length;
	for (const prompt of [`${NODE_MARKER} n1`, `${NODE_MARKER} ghost`])
		expect(await spawnAgent($, prompt)).toMatchObject({ agentId: "z1" });
	await callTool($, "updateNodeStatus", {
		agentId: "z1",
		nodeId: "n1",
		status: "in-progress",
	});
	expect(r.calls.slice(before)).toEqual([]);
	expect(r.session.appended()).toEqual([]);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /marked-worker/ })).toBeUndefined();
	// This project's roadmap opens: the agent was never put on n1.
	answer.current = answerKnown;
	await open($);
	expect(await ui.find({ text: /Wire auth/ })).toBeDefined();
	expect(await ui.find({ text: /AGENTS WITHOUT A NODE/ })).toBeDefined();
	expect(r.session.appended()).toEqual([]);
});

test("another project's roadmap: the pane does not open by itself", async ($, on) => {
	const clock = mock.clock(on);
	const r = scopeRig(on, answerElsewhere);
	on("command.register", () => ({ value: { command: "roadraven" } }));
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	await $.session.start({
		cwd: "/work/app",
		surface: "terminal",
		isInteractive: true,
	} as never);
	await clock.advance(8000);
	expect(r.writes("getRoadmap").length).toBeGreaterThan(0);
	expect(r.opens).toEqual([]);
});

test("acceptance 6: RoadRaven closed, 50 spawns and 500 tool calls make no MCP call, no note, no error", async ($, on) => {
	const r = scopeRig(on, answerClosed);
	await open($).catch(() => undefined);
	const before = r.calls.length;
	await burst($);
	expect(r.calls.length - before).toBe(0);
	expect(r.session.appended()).toEqual([]);
	expect(r.toasts).toEqual([]);
	expect(r.logs).toEqual([]);
	expect(r.prompts).toEqual([]);
});

test("acceptance 7: another project's roadmap, 50 spawns and 500 tool calls make no MCP call, no note, no error", async ($, on) => {
	const r = scopeRig(on, answerElsewhere);
	await open($);
	const before = r.calls.length;
	await burst($);
	expect(r.calls.length - before).toBe(0);
	expect(r.session.appended()).toEqual([]);
	expect(r.toasts).toEqual([]);
	expect(r.logs).toEqual([]);
	expect(r.prompts).toEqual([]);
});

test("this project's roadmap, connected: a RoadRaven tool call still refreshes the pane", async ($, on) => {
	const r = scopeRig(on, answerKnown);
	await open($);
	const before = r.writes("getRoadmap").length;
	await callTool($, "updateNodeStatus", {
		agentId: "z1",
		nodeId: "n1",
		status: "in-progress",
	});
	await new Promise<void>((done) => later(done, 20));
	expect(r.writes("getRoadmap").length - before).toBe(1);
	const ui = await $.ui.mount(PANE_PROPS);
	expect(await ui.find({ text: /Wire auth/ })).toBeDefined();
});

// --- H7: the digest after a compaction or a resume: hk-digest -----------------------------------

// The session's agents as core lists them: z1 runs on n1 (its marker), z2 runs loose, z3 is done.
const SESSION_AGENTS = [
	{
		id: "z1",
		name: "marked-worker",
		description: "build step",
		type: "general-purpose",
		status: "running",
	},
	{
		id: "z2",
		description: "find the parser",
		type: "Explore",
		status: "running",
	},
	{
		id: "z3",
		name: "finished-worker",
		description: "old step",
		type: "general-purpose",
		status: "completed",
	},
];

function digestRig(on: On, answer: Answer, list = () => SESSION_AGENTS) {
	const r = scopeRig(on, answer);
	on("agent.list", () => ({ value: list() }) as never);
	const seen: { source: string; agent_id?: string }[] = [];
	on("classic.SessionStart", (_$, e) => {
		seen.push({ source: e.source, agent_id: e.agent_id });
		return {};
	});
	return { ...r, seen };
}

const startAs = (
	$: Engine,
	source: string,
	more: Record<string, unknown> = {},
) => $.classic.SessionStart({ source, ...more } as never);

const textsOf = (rows: readonly { message: unknown }[]) =>
	rows.map((row) =>
		(row.message as { content: { text: string }[] }).content
			.map((c) => c.text)
			.join(""),
	);

for (const [source, opening] of [
	["compact", "After a context compaction"],
	["resume", "After a session resume"],
] as const)
	test(`after a ${source} the orchestrator gets one note: roadmap file, owned nodes, running agents, reload line`, async ($, on) => {
		const r = digestRig(on, answerKnown);
		await open($);
		await spawnAgent($, `${NODE_MARKER} n1`);
		await startAs($, source);
		expect(r.seen).toEqual([{ source, agent_id: undefined }]);
		const rows = r.session.appended();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.agentId).toBeUndefined();
		expect(rows[0]?.message).toMatchObject({ type: "user" });
		const [text] = textsOf(rows);
		expect(text).toContain(`[RoadRaven pane] ${opening}`);
		expect(text).toContain('Roadmap file: "/work/plan.roadraven.json"');
		expect(text).toContain('- n1 "Wire auth": in-progress');
		expect(text).toContain('- "marked-worker" (z1): node n1 "Wire auth"');
		expect(text).toContain('- "find the parser" (z2): no node');
		expect(text).not.toContain("finished-worker");
		expect(text).toContain(
			"RoadRaven tools may be unloaded: load them before the next write",
		);
		expect(r.prompts).toEqual([]);
	});

test("startup, clear and fork add no note, nor does a sub-agent's compaction", async ($, on) => {
	const r = digestRig(on, answerKnown);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	for (const source of ["startup", "clear", "fork"]) await startAs($, source);
	await startAs($, "compact", {
		agent_id: "z1",
		agent_type: "general-purpose",
	});
	expect(r.seen.map((s) => s.source)).toEqual([
		"startup",
		"clear",
		"fork",
		"compact",
	]);
	expect(r.session.appended()).toEqual([]);
	expect(r.prompts).toEqual([]);
});

for (const [why, answer] of [
	["RoadRaven closed", answerClosed],
	["another project's roadmap", answerElsewhere],
	[
		"no roadmap open",
		() => new Error("Error (no_file_loaded): No roadmap is open."),
	],
] as const)
	test(`${why}: a compaction adds no note and makes no MCP call`, async ($, on) => {
		const r = digestRig(on, answer);
		await open($).catch(() => undefined);
		const before = r.calls.length;
		for (const source of ["compact", "resume"]) await startAs($, source);
		expect(r.calls.length - before).toBe(0);
		expect(r.session.appended()).toEqual([]);
		expect(r.toasts).toEqual([]);
		expect(r.logs).toEqual([]);
		expect(r.prompts).toEqual([]);
	});

test("a digest that fails leaves the session start alone and adds no note", async ($, on) => {
	const r = digestRig(on, answerKnown, () => {
		throw new Error("agent list unavailable");
	});
	await open($);
	await expect(startAs($, "compact")).resolves.toBeDefined();
	expect(r.seen.map((s) => s.source)).toEqual(["compact"]);
	expect(r.session.appended()).toEqual([]);
});

test("a resume as the first thing a fresh process does still sends its one note", async ($, on) => {
	const clock = mock.clock(on);
	// What the session before the resume saved: z1 owns n1.
	on("store.get", { key: STORE_KEY }, () => ({
		value: { ...saved, owners: { n1: "z1" } },
	}));
	const r = digestRig(on, answerKnown);
	on("command.register", () => ({ value: { command: "roadraven" } }));
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	await $.session.start({
		cwd: "/work/app",
		surface: "terminal",
		isInteractive: true,
	} as never);
	// The session's first read may still be in flight: the digest waits for it, it doesn't ask again.
	await startAs($, "resume");
	await clock.advance(3000);
	expect(r.writes("getRoadmap").length).toBeLessThanOrEqual(2);
	const texts = textsOf(r.session.appended());
	expect(texts).toHaveLength(1);
	expect(texts[0]).toContain('- n1 "Wire auth": in-progress');
});

// --- the mod's own calls come back through its own tool.call hook: hk-own-calls ------------------

// While one of the mod's handlers runs, Claude Code 2.1.358 raises the mod's own $.mcp.call as a
// tool.call through the mod's own hook. The kit does not, so the answer raises it here once armed;
// `during` is what else lands while a getRoadmap is in flight. Past OWN_LIMIT reads the app stops
// answering, so a loop ends as a failed test, not as a run that never returns.
const OWN_LIMIT = 20;

function ownCallRig(
	$: Engine,
	on: On,
	during: () => Promise<unknown> = async () => undefined,
) {
	const state = { isArmed: false, asked: 0 };
	const answer: Answer = async (c) => {
		if (!state.isArmed) return answerKnown(c);
		state.asked += 1;
		if (state.asked > OWN_LIMIT)
			return new Error("Error (app_not_running): RoadRaven is not running.");
		await callTool($, c.tool, c.args);
		if (c.tool === "getRoadmap") await during();
		return answerKnown(c);
	};
	const r = digestRig(on, answer);
	const arm = (isArmed: boolean) => {
		state.isArmed = isArmed;
	};
	return { ...r, arm };
}

test("/roadraven: the mod's own read, coming back through its own hook, is asked once", async ($, on) => {
	const r = ownCallRig($, on);
	await open($);
	const before = r.writes("getRoadmap").length;
	r.arm(true);
	await open($);
	expect(r.writes("getRoadmap").length - before).toBe(1);
});

test("a compaction with the app open: one read, one note, and the session start returns", async ($, on) => {
	const r = ownCallRig($, on);
	await open($);
	const before = r.writes("getRoadmap").length;
	r.arm(true);
	await startAs($, "compact");
	expect(r.writes("getRoadmap").length - before).toBe(1);
	expect(r.session.appended()).toHaveLength(1);
});

test("a write that lands during every read cannot keep one refresh reading: three reads, then the next refresh still runs", async ($, on) => {
	const r = ownCallRig($, on, () =>
		callTool($, "updateNodeStatus", {
			agentId: "z1",
			nodeId: "n1",
			status: "in-progress",
		}),
	);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	const before = r.writes("getRoadmap").length;
	r.arm(true);
	await open($);
	expect(r.writes("getRoadmap").length - before).toBe(3);
	r.arm(false);
	await open($);
	expect(r.writes("getRoadmap").length - before).toBe(4);
});

// --- H4: an agent that finishes without touching its node: hk-finish ----------------------------

const UNTOUCHED = /finished its run without a status or notes write/;
const untouchedRows = (r: {
	session: { appended: () => readonly { message: unknown }[] };
}) => textsOf(r.session.appended()).filter((t) => UNTOUCHED.test(t));

test("an agent that finishes without touching its node tells the orchestrator once, as context", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	expect(await finishRun($)).toMatchObject({ text: "done" });
	const rows = r.session.appended();
	expect(rows).toHaveLength(1);
	expect(rows[0]?.agentId).toBeUndefined();
	expect(rows[0]?.message).toMatchObject({ type: "user" });
	const [text] = textsOf(rows);
	expect(text).toContain('agent "marked-worker" (z1) finished its run');
	expect(text).toContain('- n1 "Wire auth": in-progress');
	expect(text).toContain("Check the node before trusting the agent's report.");
	expect(r.prompts).toEqual([]);
});

test("twice finishing agent is reported once", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await finishRun($);
	await finishRun($);
	expect(untouchedRows(r)).toHaveLength(1);
});

test("resume then finish again: each run without a write is reported once", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await finishRun($);
	await spawnAgent($, "Carry on.", { resume: { agentId: "z1" } });
	await finishRun($);
	await finishRun($);
	expect(untouchedRows(r)).toHaveLength(2);
});

test("a write before the resume does not count for the resumed run", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await callTool($, "updateNodeStatus", {
		agentId: "z1",
		nodeId: "n1",
		status: "in-progress",
	});
	await finishRun($);
	expect(untouchedRows(r)).toEqual([]);
	await spawnAgent($, "Carry on.", { resume: { agentId: "z1" } });
	await finishRun($);
	expect(untouchedRows(r)).toHaveLength(1);
});

test("wrote status only: no note", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await callTool($, "updateNodeStatus", {
		agentId: "z1",
		nodeId: "n1",
		status: "in-progress",
	});
	await finishRun($);
	expect(untouchedRows(r)).toEqual([]);
});

test("wrote notes only: no note", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await callTool($, "updateNodeNotes", {
		agentId: "z1",
		nodeId: "n1",
		notes: "step 1 done",
		mode: "append",
	});
	await finishRun($);
	expect(untouchedRows(r)).toEqual([]);
});

test("wrote notes through updateNodes: no note", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await callTool($, "updateNodes", {
		agentId: "z1",
		updates: [{ nodeId: "n1", notes: "x", notesMode: "append" }],
	});
	await finishRun($);
	expect(untouchedRows(r)).toEqual([]);
});

test("the orchestrator's write and a child the agent created do not count as the agent touching its node", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	await callTool($, "updateNodeNotes", {
		nodeId: "n1",
		notes: "from main",
		mode: "append",
	});
	await callTool($, "createNode", {
		agentId: "z1",
		parentId: "n1",
		title: "sub-step",
	});
	await callTool($, "updateNodeStatus", {
		agentId: "z1",
		nodeId: "p1",
		status: "in-progress",
	});
	await finishRun($);
	const rows = untouchedRows(r);
	expect(rows).toHaveLength(1);
	expect(rows[0]).toContain('- n1 "Wire auth": in-progress');
	expect(rows[0]).not.toContain("p1");
});

test("none (review) agent: no note", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, `${NODE_MARKER} none (review)`);
	await finishRun($);
	expect(r.session.appended()).toEqual([]);
});

test("an agent with no marker and no claim: no note", async ($, on) => {
	const r = markerRig(on);
	await open($);
	await spawnAgent($, "Find where the parser lives.");
	await finishRun($);
	expect(r.session.appended()).toEqual([]);
});

for (const status of ["completed", "blocked"])
	test(`a node already ${status}: no note`, async ($, on) => {
		const tree = withStatus("n1", status);
		const r = markerRig(on, { current: (c) => answerRR(c, tree) });
		await open($);
		await spawnAgent($, `${NODE_MARKER} n1`);
		await finishRun($);
		expect(r.session.appended()).toEqual([]);
	});

test("disconnected: an untouched node adds no note and the finish makes no MCP call", async ($, on) => {
	const answer = { current: answerKnown };
	const r = markerRig(on, answer);
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	answer.current = answerClosed;
	await open($).catch(() => undefined);
	const before = r.calls.length;
	expect(await finishRun($)).toMatchObject({ text: "done" });
	expect(r.calls.length).toBe(before);
	expect(r.session.appended()).toEqual([]);
});

test("elsewhere: with another project's roadmap open, an untouched node adds no note and no MCP call", async ($, on) => {
	const answer = { current: answerKnown };
	const r = scopeRig(on, (c) => answer.current(c));
	await open($);
	await spawnAgent($, `${NODE_MARKER} n1`);
	answer.current = answerElsewhere;
	await open($);
	const before = r.calls.length;
	await finishRun($);
	expect(r.calls.length).toBe(before);
	expect(r.session.appended()).toEqual([]);
});

// --- statuses per roadmap (D-1): the pane asks a status's category, never its id ---------------

// A roadmap with its own statuses: none of these ids is one the pane's code names.
const custom = {
	revision: 1,
	filePath: "/work/plan.roadraven.json",
	schema: {
		statusConfig: [
			{ id: "todo", label: "To do", category: "open" },
			{ id: "doing", label: "Doing", category: "active" },
			{ id: "check", label: "Check", category: "active" },
			{ id: "stuck", label: "Stuck", category: "waiting" },
			{ id: "shipped", label: "Shipped", category: "done" },
		],
		nodes: [
			{
				id: "root",
				title: "Root",
				status: "todo",
				children: [
					{
						id: "c1",
						title: "Build API",
						status: "doing",
						children: [
							{ id: "c2", title: "Schema", status: "shipped" },
							{ id: "c3", title: "Handlers", status: "check" },
						],
					},
					{ id: "c4", title: "Needs a key", status: "stuck" },
					{ id: "c5", title: "Write docs", status: "todo" },
					{ id: "cu1", title: "API answers", status: "check", type: "uat" },
					{
						id: "cu2",
						title: "Docs read well",
						status: "stuck",
						type: "uat",
						notes: "**UAT failed** (2026-12-01): typo",
					},
					{ id: "cu3", title: "Not built", status: "todo", type: "uat" },
				],
			},
		],
	},
};
const answerCustom: Answer = (c) => answerRR(c, custom);

test("custom statuses: active work, ready UAT, backlog and done are read by category", async ($, on) => {
	const r = rig(on, { current: answerCustom });
	const ui = await markAndSend($, []);
	expect(
		await ui.find({ text: /2 active · 0 awaiting UAT · 1 UAT · 2 backlog/ }),
	).toBeDefined();
	expect(await ui.find({ text: /Build API/ })).toBeDefined();
	expect(await ui.find({ text: /Handlers/ })).toBeDefined();
	expect(await ui.find({ key: "pass-cu1" })).toBeDefined();
	expect(await ui.find({ key: "pass-cu3" })).toBeUndefined();
	expect(await ui.find({ text: /1 not ready yet/ })).toBeDefined();
	expect(
		await ui.find({ text: /Docs read well · failed, waiting for a fix/ }),
	).toBeDefined();
	expect(await ui.find({ key: barKey("c1") })).toMatchObject({
		props: { props: { done: 1, total: 2 } },
	});
	expect(r.statuses).toContain("RR 2 active · 0 awaiting · 1 UAT");
});

test("custom statuses: Pass writes the roadmap's first done status, Fail its first waiting status", async ($, on) => {
	const r = rig(on, { current: answerCustom });
	const ui = await markAndSend($, ["pass-cu1"]);
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodes").map((c) => c.args.updates)).toEqual([
		[{ nodeId: "cu1", status: "shipped", metadata: { uat: "pass" } }],
	]);
	expect(r.prompts[0]).toContain("(pass → shipped, fail → stuck)");

	await ui.press({ key: "fail-cu1" });
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodes").map((c) => c.args.updates)[1]).toEqual([
		{ nodeId: "cu1", status: "stuck", metadata: { uat: "fail" } },
	]);
});

test("Waiting for you: waiting nodes plus ready UAT, shown only while a node waits", async ($, on) => {
	rig(on, { current: answerCustom });
	const ui = await markAndSend($, []);
	expect(await ui.find({ text: / WAITING FOR YOU / })).toBeDefined();
	expect(await ui.find({ text: /Needs a key/ })).toBeDefined();
	expect(await ui.find({ text: /\+ 1 UAT check\(s\) below/ })).toBeDefined();
	// A failed UAT item is the agent's to fix, not the user's: it stays out of the section.
	expect(await ui.find({ key: "goto-cu2" })).toBeUndefined();
});

test("the four built-in statuses, as the app sends them: no Waiting for you without a waiting node", async ($, on) => {
	const legacy = {
		...roadmap,
		schema: {
			...roadmap.schema,
			statusConfig: [
				{ id: "not-started", label: "Not Started" },
				{ id: "in-progress", label: "In Progress" },
				{ id: "completed", label: "Completed" },
				{ id: "blocked", label: "Blocked" },
			],
		},
	};
	const r = rig(on, { current: (c) => answerRR(c, legacy) });
	const ui = await markAndSend($, ["pass-u1", "fail-u5"]);
	expect(
		await ui.find({ text: /1 active · 1 awaiting UAT · 2 UAT · 1 backlog/ }),
	).toBeDefined();
	expect(await ui.find({ text: / WAITING FOR YOU / })).toBeUndefined();
	await ui.press({ key: "uat-submit" });
	expect(r.writes("updateNodes").map((c) => c.args.updates)).toEqual([
		[
			{ nodeId: "u5", status: "blocked", metadata: { uat: "fail" } },
			{ nodeId: "u1", status: "completed", metadata: { uat: "pass" } },
		],
	]);
	expect(r.prompts[0]).toContain("(pass → completed, fail → blocked)");
});

test("Waiting for you on the four built-in statuses: a blocked node that is not UAT", async ($, on) => {
	const blocked = withStatus("n1", "blocked");
	rig(on, { current: (c) => answerRR(c, blocked) });
	const ui = await markAndSend($, []);
	expect(await ui.find({ text: / WAITING FOR YOU / })).toBeDefined();
	expect(await ui.find({ key: "goto-n1" })).toBeDefined();
});
