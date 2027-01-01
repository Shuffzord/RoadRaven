import type { NodeCheck } from "../../../../../packages/core/src/check";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../../packages/core/src/statusCategory";
import { LOGO_FX_VARIANT, type LogoFxVariant } from "../lib/logoFx/constants";

/** One line of narration: who or which act, and what is said. */
export interface DemoLine {
	tag: string;
	text: string;
}

/** Where the camera goes: the cards to frame, or the whole canvas. */
export type DemoShot = readonly string[] | "wide";

/**
 * What the viewer does to the tree, with the app's own commands: "all" and
 * "none" are the canvas menu's "Collapse all" and "Expand all", a list of ids
 * is a click on each card's chevron.
 */
export type DemoFold = "all" | "none" | readonly string[];

/**
 * The scripted run the demo page replays. Every `call` is an agent tool call
 * in the shape an MCP host sends it, and the page hands it to the same
 * dispatcher (handleAgentRequest), so the canvas reacts as it does to a real
 * agent. Only the agent is missing.
 *
 * To change the show, edit DEMO_STEPS. To see it, run the dev server and open
 * /demo/. To record it again, run `bun run demo:record` from the repo root
 * (scripts/demo): it writes the video and the GIF to artifacts/demo. To
 * publish it, run `bun run demo:build`: it writes the static page to
 * docs/demo, which GitHub Pages serves.
 *
 * Direction notes:
 * - The camera moves a second before the change it is there for, so the
 *   change happens in close-up.
 * - A cameraFitView only runs in a wide shot that has settled: the app
 *   measures the canvas for a fit, and measures wrong while the demo camera
 *   is zoomed in or still pulling back. A close-up in turn waits for the
 *   fit's own pan to land. demoScript.test.ts holds the script to both.
 * - The background logo reacts to the calls by itself (lib/logoFx/triggers):
 *   a batch, a blocked node, a finished phase. One effect plays at a time and
 *   a request during it or its cooldown is dropped, so the waits leave room
 *   for the effects worth seeing.
 */
export interface DemoStep {
	/** Pause before the step, in ms. */
	wait: number;
	/** Narration, shown under the canvas until the next line. */
	say?: DemoLine;
	call?: { tool: string; args: Record<string, unknown> };
	/** A logo effect to ask for where no tool call triggers one. */
	fx?: LogoFxVariant;
	shot?: DemoShot;
	fold?: DemoFold;
}

type Direction = Pick<DemoStep, "say" | "shot" | "fold">;

const GOAL = "windows";

/** A new roadmap holding only the goal; a fresh object for every run. */
export function demoRoadmap(): RoadmapSchema {
	return {
		version: "1.0",
		title: "Windows in Rust by Friday",
		statusConfig: NEW_ROADMAP_STATUS_CONFIG.map((e) => ({ ...e })),
		typeConfig: [
			{ id: "goal", label: "Goal" },
			{ id: "phase", label: "Phase" },
			{ id: "area", label: "Area" },
			{ id: "task", label: "Task" },
			{ id: "uat", label: "UAT" },
		],
		nodes: [
			{
				id: GOAL,
				title: "Rewrite Windows in Rust",
				status: "not-started",
				type: "goal",
			},
		],
	};
}

type Update = { nodeId: string } & Record<string, unknown>;

const line = (tag: string, text: string): DemoLine => ({ tag, text });

const create = (
	wait: number,
	parentId: string,
	id: string,
	title: string,
	type: string,
	check?: NodeCheck,
): DemoStep => ({
	wait,
	call: { tool: "createNode", args: { parentId, id, title, type, check } },
});

const update = (
	wait: number,
	updates: Update[],
	direction: Direction = {},
): DemoStep => ({
	wait,
	...direction,
	call: { tool: "updateNodes", args: { updates } },
});

const fitView = (wait: number): DemoStep => ({
	wait,
	call: { tool: "cameraFitView", args: {} },
});

/** The agent has a node's check run. checkDesk.ts says how it ends. */
const runCheck = (
	wait: number,
	nodeId: string,
	direction: Direction,
): DemoStep => ({
	wait,
	...direction,
	call: { tool: "checkNode", args: { nodeId } },
});

/** A status reported by CI, which shows the GitHub Actions badge on the card. */
const ciPassed = (
	wait: number,
	nodeId: string,
	direction: Direction = {},
): DemoStep => ({
	wait,
	...direction,
	call: {
		tool: "updateNodeStatus",
		args: { nodeId, status: "completed", meta: { source: "github-actions" } },
	},
});

/** The agent selects a node, opens the path to it and centres it. */
const reveal = (
	wait: number,
	nodeId: string,
	direction?: Direction,
): DemoStep => ({
	wait,
	call: { tool: "revealNode", args: { nodeId } },
	...direction,
});

/**
 * The encore: one more phase, grown in depth rather than in siblings so the
 * whole tree stays in the frame. Each app has a few features, and under each
 * feature runs a chain of tasks handed from one sub-agent down to the next:
 * 90 nodes, 100 with the first plan, ten levels.
 */
const OFFICE = "office";

const APPS: readonly (readonly [
	id: string,
	title: string,
	/** Each feature, and how many links the chain under it has. */
	features: readonly (readonly [id: string, title: string, links: number])[],
])[] = [
	[
		"excel",
		"Excel",
		[
			["formulas", "Formulas", 6],
			["pivots", "Pivot tables", 5],
			["macros", "Macros", 6],
			["dates", "Dates", 6],
		],
	],
	[
		"word",
		"Word",
		[
			["layout", "Page layout", 6],
			["tables", "Tables", 4],
			["changes", "Track changes", 6],
		],
	],
	[
		"outlook",
		"Outlook",
		[
			["replyall", "Reply all", 6],
			["search", "Search", 5],
			["calendar", "Calendar", 6],
		],
	],
	[
		"slides",
		"PowerPoint",
		[
			["transitions", "Transitions", 6],
			["clipart", "Clip art", 6],
			["comic", "Comic Sans", 4],
		],
	],
];

/** What each sub-agent hands the next one, top to bottom. */
const HANDED_DOWN = [
	"Port to Rust",
	"Make it compile",
	"Satisfy the borrow checker",
	"Add lifetimes",
	"Add more lifetimes",
	"May I use unsafe?",
];

const FEATURES = APPS.flatMap(([app, , features]) =>
	features.map(([id, title, links]) => ({
		app,
		id: `${app}-${id}`,
		title,
		links,
	})),
);

/** Link `n` of the chain under a feature; link 0 is the feature itself. */
const link = (feature: string, n: number): string =>
	n === 0 ? feature : `${feature}-${n}`;

/** Creates the Office phase one level at a time, refitting after each. */
const growOffice = (wait: number): DemoStep[] =>
	[
		[create(wait, GOAL, OFFICE, "Office", "phase")],
		APPS.map(([app, title]) => create(wait, OFFICE, app, title, "area")),
		FEATURES.map(({ app, id, title }) => create(wait, app, id, title, "task")),
		...HANDED_DOWN.map((title, n) =>
			FEATURES.filter(({ links }) => links > n).map(({ id }) =>
				create(wait, link(id, n), link(id, n + 1), title, "task"),
			),
		),
	].flatMap((level) => [...level, fitView(wait)]);

/** Every app's nth feature with the whole chain under it, set to Building. */
const startChains = (nth: number): Update[] =>
	APPS.flatMap(([app, , features]) => {
		const [id, , links] = features[nth];
		return Array.from({ length: links + 1 }, (_, n) => ({
			nodeId: link(`${app}-${id}`, n),
			status: "building",
		}));
	});

/** The far end of one chain, where the handing down stops. */
const STUCK_CHAIN = "outlook-replyall";
const STUCK = link(STUCK_CHAIN, 6);

export const DEMO_STEPS: readonly DemoStep[] = [
	// ---- The ask. The lone goal sits in the middle, also after a restart:
	// the fit waits for a side panel left open by the last run to slide shut.
	fitView(500),
	{
		wait: 300,
		say: line("You", '"Rewrite Windows in Rust. By Friday."'),
		// The effect the app plays when an agent connects.
		fx: LOGO_FX_VARIANT.CIRCUIT_PULSE,
	},

	// ---- The plan.
	update(
		2200,
		[
			{
				nodeId: GOAL,
				status: "building",
				notes: "All of Windows, rewritten in Rust and shipped by Friday.",
			},
		],
		{
			say: line(
				"Plan",
				"Your agent turns the ask into a tree: three phases, six tasks.",
			),
		},
	),
	create(350, GOAL, "kernel", "Kernel", "phase"),
	create(350, GOAL, "shell", "Shell", "phase"),
	create(350, GOAL, "legacy", "Legacy", "phase"),
	fitView(200),
	create(250, "kernel", "kernel-drivers", "Borrow-check the drivers", "task"),
	create(250, "kernel", "kernel-scheduler", "Port the scheduler", "task"),
	create(250, "shell", "shell-start", "Rewrite the Start menu", "task"),
	create(250, "shell", "shell-clippy", "Get Clippy past clippy", "task", {
		run: ["cargo", "clippy", "--", "-D", "warnings"],
	}),
	create(250, "legacy", "legacy-bsod", "Keep the blue screen blue", "task"),
	create(250, "legacy", "legacy-uat", "Solitaire still works", "uat"),
	fitView(300),

	// ---- The run. One call for all three agents: the logo's agent-batch effect.
	update(
		1300,
		[
			{ nodeId: "kernel", status: "building" },
			{ nodeId: "kernel-drivers", status: "building" },
			{ nodeId: "shell", status: "building" },
			{ nodeId: "shell-start", status: "building" },
			{ nodeId: "legacy", status: "building" },
			{ nodeId: "legacy-bsod", status: "building" },
		],
		{
			say: line(
				"Run",
				"Three sub-agents take a phase each. Every card is live.",
			),
		},
	),

	// ---- Trouble. Blocked plays the glitch, the one effect that may interrupt
	// another. The cards stay blocked for 4.9 s.
	{ wait: 1800, shot: ["kernel", "kernel-drivers"] },
	update(
		1000,
		[
			{ nodeId: "kernel", status: "blocked" },
			{
				nodeId: "kernel-drivers",
				status: "blocked",
				notes:
					"Blocked: 9,412 drivers fail the borrow checker. May I use unsafe?",
				notesMode: "append",
			},
		],
		{
			say: line(
				"Blocked",
				'The kernel agent asks: "9,412 drivers fail the borrow checker. May I use unsafe?"',
			),
		},
	),
	// Off camera, for the pull-back to reveal.
	update(1700, [
		{ nodeId: "shell-start", status: "completed" },
		{ nodeId: "shell-clippy", status: "building" },
		{
			nodeId: "legacy-bsod",
			status: "completed",
			notes: "Same blue. Now memory safe.",
			notesMode: "append",
		},
	]),
	{ wait: 1700, say: line("You", '"No."') },
	update(
		1500,
		[
			{ nodeId: "kernel", status: "building" },
			{
				nodeId: "kernel-drivers",
				status: "building",
				notes: "Answer: no.",
				notesMode: "append",
			},
		],
		{ say: line("Run", "The agent takes the answer and carries on.") },
	),
	{
		wait: 1700,
		shot: "wide",
		say: line("Run", "Meanwhile, the other two kept going."),
	},

	// ---- Proof. The one call in the script that the app refuses.
	{ wait: 1400, shot: ["shell-clippy"] },
	update(1000, [{ nodeId: "shell-clippy", status: "completed" }], {
		say: line(
			"Proof",
			"The Shell agent says done. This task has a check, so the app says no.",
		),
	}),
	runCheck(2600, "shell-clippy", {
		say: line(
			"Proof",
			"The check runs cargo clippy: 412 warnings. Still open.",
		),
	}),
	update(
		2200,
		[
			{
				nodeId: "shell-clippy",
				notes: "0 clippy warnings. Clippy asks if you are writing a kernel.",
				notesMode: "append",
			},
		],
		{ say: line("Run", "The agent goes back, fixes all 412 and commits.") },
	),
	runCheck(1600, "shell-clippy", {
		say: line("Proof", "The check runs again and passes."),
	}),
	update(1300, [{ nodeId: "shell-clippy", status: "completed" }], {
		say: line("Proof", "Now done counts. The card names the commit."),
	}),

	// ---- Review. The last task of a phase plays the phase-completed effect.
	{ wait: 2200, shot: ["shell"] },
	update(
		1000,
		[
			{
				nodeId: "shell",
				status: "review",
				git: { branch: "feat/shell", pr: 98 },
			},
			{ nodeId: "kernel-drivers", status: "completed" },
			{ nodeId: "kernel-scheduler", status: "building" },
		],
		{
			say: line(
				"Review",
				"Shell is finished. It opens PR #98 and waits in Review.",
			),
		},
	),
	ciPassed(2800, "shell", {
		say: line("CI", "CI goes green and closes the card. No agent involved."),
	}),
	update(
		2100,
		[
			{ nodeId: "kernel-scheduler", status: "completed" },
			{
				nodeId: "kernel",
				status: "review",
				git: { branch: "feat/kernel", pr: 95 },
			},
			{
				nodeId: "legacy",
				status: "review",
				git: { branch: "feat/legacy", pr: 2000 },
			},
		],
		{
			shot: "wide",
			say: line(
				"Review",
				"The other phases follow, each waiting on its own pull request.",
			),
		},
	),
	// The proof lines made the cards taller.
	fitView(900),
	// Late enough for the logo to be free again after the phase effect.
	ciPassed(1800, "kernel"),

	// ---- The human check.
	{ wait: 700, shot: ["legacy", "legacy-uat"] },
	update(1000, [{ nodeId: "legacy-uat", status: "review" }], {
		say: line(
			"Your call",
			"One check needs a human: does Solitaire still work?",
		),
	}),
	update(
		2800,
		[
			{
				nodeId: "legacy-uat",
				status: "completed",
				notes: "Passed: one game won. The cards still bounce.",
				notesMode: "append",
			},
		],
		{ say: line("Your call", "You play one game. The cards still bounce.") },
	),
	ciPassed(1600, "legacy"),

	// ---- Done.
	update(1300, [{ nodeId: GOAL, status: "completed" }], {
		shot: "wide",
		say: line("Done", "Windows, in Rust. It is only Thursday."),
	}),

	// ---- Encore: scale. The goal reopens and one more phase grows ten levels
	// deep. Everything stays in the wide shot until the fits are over.
	{
		wait: 2200,
		say: line("You", '"You have a day left. Do Office."'),
	},
	update(2000, [{ nodeId: GOAL, status: "building" }], {
		fold: ["kernel", "shell", "legacy"],
		say: line(
			"Plan",
			"Finished phases fold away. Office splits again and again.",
		),
	}),
	...growOffice(32),
	update(
		700,
		[
			{ nodeId: OFFICE, status: "building" },
			...APPS.map(([app]) => ({ nodeId: app, status: "building" })),
			...startChains(0),
		],
		{
			say: line(
				"Scale",
				"100 nodes, ten levels deep. Each one still reports its own status.",
			),
		},
	),
	update(1400, startChains(1)),
	{ wait: 900, shot: [link(STUCK_CHAIN, 5), STUCK] },
	update(
		1300,
		[
			{
				nodeId: STUCK,
				status: "blocked",
				notes:
					"Blocked: the Outlook agent wants unsafe for Reply all. The answer was no on Monday.",
				notesMode: "append",
			},
		],
		{ say: line("Blocked", "Nine levels down, a sub-agent gets stuck.") },
	),

	// ---- Encore: control. Folding is the viewer's doing; finding the stuck
	// node is the agent's, with the app's own revealNode.
	{
		wait: 2400,
		shot: "wide",
		say: line(
			"Control",
			"It stays yours to steer. Fold all 100 into one card.",
		),
	},
	{ wait: 900, fold: "all" },
	fitView(250),
	reveal(1800, STUCK, {
		say: line(
			"Control",
			"Then ask what needs you. The agent opens the path to it.",
		),
	}),
	// The whole plan again, beside the one node that needs an answer.
	{
		wait: 3000,
		fold: "none",
		say: line("RoadRaven", "However big it gets, the plan watches itself."),
	},
	fitView(250),
	{ wait: 1500 },
];
