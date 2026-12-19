import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
	AMBER,
	agentLine,
	agentName,
	brief,
	buildView,
	CHOICE,
	categoryOf,
	countsLine,
	dataDirPath,
	decisionLine,
	defaultStatusFor,
	FILE_LABEL,
	flatten,
	framed,
	isMonospaceTheme,
	mayTell,
	newTerminalOfTab,
	nextPlan,
	nodeState,
	PANEL_NODE,
	PANEL_NODE_ID,
	panelRows,
	pickFont,
	progressLabel,
	q,
	type RawNode,
	ROW,
	retryDelay,
	reviewedText,
	roleOf,
	runAgent,
	STATUS_CATEGORIES,
	sections,
	sendPlan,
	sendTarget,
	skippedLine,
	TOGGLE_NODE,
	TOGGLE_NODE_ID,
	themeIdOf,
	themePaths,
	tieAgents,
	toPalette,
	uatNoteLine,
	uatToast,
} from "../../../../herdr/roadraven-mod/mods/roadraven/model.js";
import {
	STATUS_CATEGORIES as CORE_CATEGORIES,
	categoryOf as coreCategoryOf,
	defaultStatusFor as coreDefaultStatusFor,
	LEGACY_STATUS_CONFIG,
	NEW_ROADMAP_STATUS_CONFIG,
} from "../../../../packages/core/src/statusCategory";
import {
	flatten as paneFlatten,
	isReadyUat as paneIsReadyUat,
	isUat as paneIsUat,
	workCounts as paneWorkCounts,
} from "../../../../plugins/roadraven-hud/hooks/roadmap";
import {
	AMBER as PANE_AMBER,
	toPalette as paneToPalette,
} from "../../../../plugins/roadraven-hud/hooks/theme";

const ROOT = join(__dirname, "../../../..");

// plan.ts and bar.tsx type-check only against the pane's own "claude-code" types, which this
// program doesn't have, so they are loaded by path and typed as the copies that must equal them.
type Model =
	typeof import("../../../../herdr/roadraven-mod/mods/roadraven/model.js");
const loadPane = (file: string) =>
	import(pathToFileURL(join(ROOT, "plugins/roadraven-hud/hooks", file)).href);
const panePlan = (await loadPane("plan.ts")) as Pick<
	Model,
	| "brief"
	| "decisionLine"
	| "framed"
	| "nextPlan"
	| "q"
	| "reviewedText"
	| "sendPlan"
	| "skippedLine"
	| "uatNoteLine"
	| "uatToast"
>;
const paneBar = (await loadPane("bar.tsx")) as {
	BAR_CELLS: number;
	progressText: (fraction: number, done: number, total: number) => string;
};
const MOD = join(ROOT, "herdr/roadraven-mod/mods/roadraven");
const PANE_THEMES = join(ROOT, "plugins/roadraven-hud/themes");

// The Herdr panel mod is installed on its own (a gallery entry), so it keeps copies of core's
// category rule and of the Claude Code pane's rules, texts and palette. This pins every copy.
describe("herdr roadraven mod: status categories match core", () => {
	it("has core's categories", () => {
		expect([...STATUS_CATEGORIES]).toEqual([...CORE_CATEGORIES]);
	});

	it("reads a roadmap without statusConfig as core does", () => {
		for (const s of LEGACY_STATUS_CONFIG)
			expect(categoryOf([], s.id)).toBe(s.category);
		for (const c of CORE_CATEGORIES)
			expect(defaultStatusFor([], c)).toBe(coreDefaultStatusFor({}, c));
	});

	it("reads the new-roadmap set as core does", () => {
		const config = [...NEW_ROADMAP_STATUS_CONFIG];
		for (const s of config)
			expect(categoryOf(config, s.id)).toBe(
				coreCategoryOf({ statusConfig: config }, s.id),
			);
		for (const c of CORE_CATEGORIES)
			expect(defaultStatusFor(config, c)).toBe(
				coreDefaultStatusFor({ statusConfig: config }, c),
			);
	});

	it("reads entries without a category as core does; an undeclared id reads open", () => {
		const config = [
			...LEGACY_STATUS_CONFIG.map(({ id, label }) => ({ id, label })),
			{ id: "custom", label: "Custom" },
		];
		for (const s of config)
			expect(categoryOf(config, s.id)).toBe(
				coreCategoryOf({ statusConfig: config }, s.id),
			);
		expect(categoryOf(config, "gone")).toBe("open");
	});
});

describe("herdr roadraven mod: colours are the pane's, from a RoadRaven theme", () => {
	const files = readdirSync(PANE_THEMES).filter((f) => f.endsWith(".json"));

	it("ships the pane's eight theme files, byte for byte", () => {
		expect(files).toHaveLength(8);
		const own = readdirSync(join(MOD, "themes")).sort();
		expect(own).toEqual([...files].sort());
		for (const f of files)
			expect(readFileSync(join(MOD, "themes", f))).toEqual(
				readFileSync(join(PANE_THEMES, f)),
			);
	});

	it("resolves each theme to the pane's palette", () => {
		for (const f of files) {
			const theme = JSON.parse(readFileSync(join(PANE_THEMES, f), "utf8"));
			expect(toPalette(theme)).toEqual(paneToPalette(theme));
		}
		expect(AMBER).toEqual(PANE_AMBER);
		expect(toPalette({ colors: {} })).toEqual(paneToPalette({ colors: {} }));
	});

	it("follows the app's theme id as the pane does", () => {
		expect(themeIdOf('{"theme":"moss"}')).toBe("moss");
		expect(themeIdOf("{}")).toBe("amber");
		expect(themeIdOf('{"theme":"system"}')).toBe("dark");
		expect(themeIdOf("{half")).toBeUndefined();
		expect(themePaths("mods/roadraven", "C:/u/RoadRaven", "moss")).toEqual([
			"mods/roadraven/themes/moss.json",
			"C:/u/RoadRaven/themes/moss.json",
		]);
	});

	it("draws in a monospace family only for a theme that says it is monospace", () => {
		const amber = JSON.parse(
			readFileSync(join(PANE_THEMES, "amber.json"), "utf8"),
		);
		const paper = JSON.parse(
			readFileSync(join(PANE_THEMES, "paper.json"), "utf8"),
		);
		expect(isMonospaceTheme(amber)).toBe(true);
		expect(isMonospaceTheme(paper)).toBe(false);
		expect(
			isMonospaceTheme({
				colors: {},
				fonts: { sans: '"Fira Code", monospace' },
			}),
		).toBe(true);
		const fonts = ["Arial", "Consolas", "JetBrains Mono"];
		expect(pickFont(amber, fonts, "JetBrains Mono")).toBe("JetBrains Mono");
		expect(pickFont(amber, ["Arial", "Consolas"], "Not Here")).toBe("Consolas");
		expect(pickFont(paper, fonts, "JetBrains Mono")).toBeNull();
	});

	it("finds RoadRaven's user data folder the way the MCP server does", () => {
		expect(dataDirPath("windows", "C:/Users/me")).toBe(
			"C:/Users/me/AppData/Local/RoadRaven",
		);
		expect(dataDirPath("macos", "/Users/me")).toBe(
			"/Users/me/Library/Application Support/RoadRaven",
		);
		expect(dataDirPath("linux", "/home/me")).toBe("/home/me/.config/RoadRaven");
		expect(dataDirPath("linux", "/home/me", "/xdg")).toBe("/xdg/RoadRaven");
	});
});

// A small roadmap that fills every section (built-in statuses).
const node = (
	id: string,
	status: string,
	extra: Partial<RawNode> = {},
): RawNode => ({ id, title: id, status, ...extra });

const TREE: RawNode[] = [
	node("root", "in-progress", {
		children: [
			node("a1", "in-progress", {
				git: { branch: "feat/checkout", pr: 41 },
				children: [
					node("a1u1", "in-progress", {
						type: "uat",
						notes: "Ready.\nTry it.",
					}),
					node("a1u2", "in-progress", { type: "UAT" }),
					node("a1d", "completed"),
				],
			}),
			node("a2", "in-progress", {
				git: { branch: "feat/search" },
				children: [
					node("a2t", "not-started"),
					node("f1", "blocked", {
						type: "uat",
						notes: "**UAT failed** (2026-10-10): slow",
					}),
					node("a2u", "in-progress", { type: "uat" }),
					node("a2n", "not-started", { type: "uat" }),
				],
			}),
			node("w1", "blocked"),
			node("b1", "not-started"),
			node("b2", "not-started", { metadata: { priority: "next" } }),
			node("b3", "not-started"),
			node("d1", "completed", { git: { branch: "feat/search" } }),
		],
	}),
];

const ids = (list: { id: string }[]) => list.map((n) => n.id);

describe("herdr roadraven mod: sections, counts and progress match the pane", () => {
	const items = flatten(TREE, []);
	const s = sections(items);

	it("puts each item where the pane draws it, in tree order", () => {
		expect(ids(s.active)).toEqual(["root", "a1", "a2"]);
		expect(ids(s.waiting)).toEqual(["w1"]);
		expect(ids(s.uat)).toEqual(["a1u1", "a1u2", "a2u"]);
		expect(ids(s.fixing)).toEqual(["f1"]);
		expect(s.notYet).toBe(1);
		expect(ids(s.backlog)).toEqual(["a2t", "b1", "b2", "b3"]);
		expect(s.active.find((n) => n.id === "a1")?.awaitingUat).toBe(2);
	});

	it("writes the counts line in the pane's words", () => {
		const pane = paneFlatten(TREE, []);
		const { working, awaiting } = paneWorkCounts(pane);
		const uat = pane.filter(paneIsReadyUat).length;
		const backlog = pane.filter(
			(n) => n.category === "open" && !paneIsUat(n),
		).length;
		expect(countsLine(items)).toBe(
			`${working} active · ${awaiting} awaiting UAT · ${uat} UAT · ${backlog} backlog`,
		);
		expect(countsLine(items)).toBe(
			"2 active · 1 awaiting UAT · 3 UAT · 4 backlog",
		);
	});

	it("counts each item's children as the pane does, and labels the bar the same", () => {
		const pane = paneFlatten(TREE, []);
		for (const n of items) {
			const p = pane.find((x) => x.id === n.id);
			expect([n.done, n.total]).toEqual([p?.done, p?.total]);
		}
		for (const [done, total] of [
			[0, 3],
			[1, 3],
			[7, 11],
			[3, 3],
		] as const)
			expect(progressLabel(done, total)).toBe(
				paneBar
					.progressText(done / total, done, total)
					.slice(paneBar.BAR_CELLS + 1),
			);
	});
});

describe("herdr roadraven mod: Send, Run and Next plan and say what the pane does", () => {
	const items = flatten(TREE, []);
	const byId = (id: string) =>
		items.find((n) => n.id === id) as (typeof items)[number];
	const statuses = [...NEW_ROADMAP_STATUS_CONFIG];

	it("plans Send as sendPlan: ready items written, changed ones skipped", () => {
		const marked = [byId("a1u1"), byId("a1u2"), byId("f1")];
		const chosen = { a1u1: "pass", a1u2: "fail", f1: "pass" } as const;
		expect(sendPlan(marked, chosen, items, statuses)).toEqual(
			panePlan.sendPlan(marked, chosen, items, statuses),
		);
		expect(sendPlan(marked, chosen, items, []).updates).toEqual([
			{ nodeId: "a1u1", status: "completed", metadata: { uat: "pass" } },
			{ nodeId: "a1u2", status: "blocked", metadata: { uat: "fail" } },
		]);
	});

	it("words the prompt as the pane does, roadmap text quoted as data", () => {
		const plan = sendPlan([byId("a1u1")], { a1u1: "fail" }, items, statuses);
		const lines = [
			decisionLine(byId("a1u1"), "fail", 'it said "no"'),
			skippedLine(byId("f1")),
		];
		expect(lines).toEqual([
			panePlan.decisionLine(byId("a1u1"), "fail", 'it said "no"'),
			panePlan.skippedLine(byId("f1")),
		]);
		expect(reviewedText(plan, lines)).toBe(panePlan.reviewedText(plan, lines));
		expect(framed("x")).toBe(panePlan.framed("x"));
		expect(q('a "b"')).toBe(panePlan.q('a "b"'));
		expect(uatNoteLine("pass", "ok")).toBe(panePlan.uatNoteLine("pass", "ok"));
		expect(CHOICE.fail.placeholder).toBe(
			"What failed? (appended to the node's notes)",
		);
	});

	it("briefs a started agent and plans Next as the pane does", () => {
		expect(brief(byId("b1"))).toBe(panePlan.brief(byId("b1")));
		expect(nextPlan(items, "b2")).toEqual(panePlan.nextPlan(items, "b2"));
		expect(nextPlan(items, "a1")).toEqual(panePlan.nextPlan(items, "a1"));
		for (const fresh of [[byId("a1u1")], [byId("a1u1"), byId("a1u2")]])
			expect(uatToast(fresh)).toBe(panePlan.uatToast(fresh));
	});
});

describe("herdr roadraven mod: who hears a Send, and which agent Run starts", () => {
	const items = flatten(TREE, []);
	const agent = (address: string, extra: Record<string, unknown> = {}) => ({
		address,
		pane: `p-${address}`,
		status: "idle",
		program: { name: `Agent ${address}` },
		...extra,
	});
	const agents = [agent("t1"), agent("t2"), agent("t3", { focused: true })];
	const ties = tieAgents(
		agents,
		items,
		[{ address: "t1", labels: { "roadraven.node": "a1" } }],
		[],
	);
	const target = (decided: string[], chosen: string | null, list = agents) =>
		sendTarget({ decided, items, ties, agents: list, chosen });

	it("tells the agent on the nearest shared ancestor of the decided items", () => {
		expect(target(["a1u1", "a1u2"], "t2")).toEqual({
			address: "t1",
			name: "Agent t1",
			via: "tie",
		});
	});

	it("else the one chosen on the Send row, else Herdr's focused agent, else the first", () => {
		expect(target(["a1u1", "a2u"], "t2")?.address).toBe("t2");
		expect(target(["a1u1", "a2u"], null)).toMatchObject({
			address: "t3",
			via: "focused",
		});
		expect(target(["a2u"], null, [agent("t1"), agent("t2")])).toMatchObject({
			address: "t1",
			via: "first",
		});
	});

	it("never picks a plain shell, and nobody when Herdr has no agent", () => {
		expect(target(["a2u"], "t9")?.address).toBe("t3");
		expect(target(["a2u"], null, [])).toBeNull();
	});

	it("starts the agent the prop names, else the first installed one Herdr knows", () => {
		const known = [
			{ key: "codex", name: "Codex", run: ["codex"], installed: false },
			{ key: "claude", name: "Claude Code", run: ["claude"], installed: true },
		];
		expect(runAgent(["pi", "--fast"], known)).toEqual({
			argv: ["pi", "--fast"],
			name: "pi",
		});
		expect(runAgent(undefined, known)).toEqual({
			argv: ["claude"],
			name: "Claude Code",
		});
		expect(runAgent([], [known[0]])).toBeNull();
	});
});

describe("herdr roadraven mod: an agent is tied to an item only when it is certain", () => {
	const items = flatten(
		[
			node("t1", "in-progress", { git: { branch: "feat/a" } }),
			node("t2", "in-progress", { git: { branch: "feat/dup" } }),
			node("t3", "not-started", { git: { branch: "feat/dup" } }),
			node("t4", "completed", { git: { branch: "feat/done" } }),
			node("t5", "completed", { git: { branch: "feat/a" } }),
		],
		[],
	);
	const agent = (n: number) => ({
		address: `t${n}0`,
		pane: `p${n}0`,
		status: "working",
	});
	const FILE = "C:/Work/Road/v.json";
	const pane = (
		n: number,
		branch: string | null,
		cwd: string | null = "C:/Work/Road/sub",
	) => ({
		pane: `p${n}0`,
		terminal: `t${n}0`,
		branch,
		cwd,
	});
	const label = (n: number, id: string) => ({
		address: `t${n}0`,
		labels: { "roadraven.node": id },
	});
	const tie = (
		terminals: ReturnType<typeof label>[],
		panes: ReturnType<typeof pane>[],
	) => tieAgents([agent(1)], items, terminals, panes, FILE)[0];

	it("takes the terminal label first, over the branch", () => {
		expect(tie([label(1, "t3")], [pane(1, "feat/a")])).toEqual({
			address: "t10",
			itemId: "t3",
			via: "label",
		});
	});

	it("else the branch of the agent's pane when exactly one open item has it", () => {
		expect(tie([], [pane(1, "feat/a")])).toEqual({
			address: "t10",
			itemId: "t1",
			via: "branch",
		});
	});

	it("does not guess: two open items on one branch give no tie", () => {
		expect(tie([], [pane(1, "feat/dup")])?.itemId).toBeNull();
	});

	it("does not fall back to the branch when the label names an unknown item", () => {
		expect(tie([label(1, "nope")], [pane(1, "feat/a")])?.itemId).toBeNull();
	});

	it("never ties a done item by branch", () => {
		expect(tie([], [pane(1, "feat/done")])?.itemId).toBeNull();
	});

	it("gives no tie without a label or a branch", () => {
		expect(tie([], [])).toEqual({ address: "t10", itemId: null, via: null });
	});
});

describe("herdr roadraven mod: the rows the panel draws, in the pane's order", () => {
	const view = buildView({
		roadmap: { title: "Doc", nodes: TREE },
		statusConfig: [],
		agents: [
			{
				address: "t1",
				pane: "p1",
				status: "working",
				program: { name: "Claude Code" },
			},
			{ address: "t2", pane: "p2", status: "idle", program: { name: "Codex" } },
		],
		terminals: [{ address: "t1", labels: { "roadraven.node": "a1" } }],
		panes: [],
	});
	const ui = {
		decided: {},
		notesOpen: {},
		backlogOpen: false,
		confirmId: "",
		starting: {},
	};
	const kinds = (rows: { kind: string }[]) => rows.map((r) => r.kind);

	it("draws the pane's sections with its pill labels and counts", () => {
		const pills = panelRows(view, ui)
			.filter((r) => r.kind === "pill")
			.map((r) => `${r.label} ${r.count}`);
		expect(pills).toEqual([
			"ACTIVE WORK 3",
			"AGENTS WITHOUT A NODE 1",
			"WAITING FOR YOU 4",
			"UAT 3",
			"BACKLOG 4",
		]);
	});

	it("puts the agent, or the pane's words for none, and a bar under each active item", () => {
		const rows = panelRows(view, ui);
		const a1 = rows.findIndex((r) => r.kind === "active" && r.item.id === "a1");
		expect(kinds(rows.slice(a1, a1 + 3))).toEqual([
			"active",
			"progress",
			"agent",
		]);
		const a2 = rows.findIndex((r) => r.kind === "active" && r.item.id === "a2");
		expect(rows[a2 + 2]).toMatchObject({ kind: "unowned", text: "no agent" });
		expect(rows[a1 + 2]).toMatchObject({ kind: "agent", address: "t1" });
		expect(
			rows.find((r) => r.kind === "unowned" && r.text.includes("awaiting")),
		).toBeUndefined();
	});

	it("draws UAT with notes, the failure line, choices, then the Send block", () => {
		const rows = panelRows(view, { ...ui, decided: { a1u1: "fail" } });
		const u1 = rows.findIndex((r) => r.kind === "uat" && r.item.id === "a1u1");
		expect(kinds(rows.slice(u1, u1 + 4))).toEqual([
			"uat",
			"notes",
			"choices",
			"itemNote",
		]);
		const at = kinds(rows).indexOf("fixing");
		expect(kinds(rows.slice(at, at + 2))).toEqual(["fixing", "failure"]);
		expect(
			rows.find((r) => r.kind === "quiet" && r.text === "1 not ready yet"),
		).toBeTruthy();
		expect(kinds(rows)).toContain("sendNote");
		expect(kinds(rows)).toContain("send");
	});

	it("keeps the backlog folded until shown, then draws at most twelve rows", () => {
		expect(kinds(panelRows(view, ui))).not.toContain("backlog");
		const open = panelRows(view, { ...ui, backlogOpen: true, confirmId: "b1" });
		expect(kinds(open).filter((k) => k === "backlog")).toHaveLength(3);
		expect(kinds(open)).toContain("confirm");
		const keys = open.map((r) => r.key);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it("names an agent by its pane, else its program, and says what it is doing", () => {
		expect(
			agentName({ pane_name: "fix login", program: { name: "Codex" } }),
		).toBe("fix login");
		expect(agentName({ pane_name: null, program: { name: "Codex" } })).toBe(
			"Codex",
		);
		const line = agentLine(
			{
				program: { name: "Claude Code" },
				status: "working",
				since: 1000,
				title: "Editing main.js",
			},
			66000,
		);
		expect(line).toEqual({
			label: "Claude Code",
			meta: "working · 1m 5s",
			doing: "Editing main.js",
		});
	});

	it("tries again after 5 s, then every 30 s", () => {
		expect(retryDelay(1)).toBe(5000);
		expect(retryDelay(2)).toBe(30000);
		expect(retryDelay(9)).toBe(30000);
	});
});

describe("herdr roadraven mod: the notes row opens only when there is more to show", () => {
	const rowFor = (notes: string, open: boolean) => {
		const view = buildView({
			roadmap: {
				title: "Doc",
				nodes: [
					node("r", "in-progress", {
						children: [node("u", "in-progress", { type: "uat", notes })],
					}),
				],
			},
			statusConfig: [],
			agents: [],
			terminals: [],
			panes: [],
		});
		const ui = {
			decided: {},
			notesOpen: { u: open },
			backlogOpen: false,
			confirmId: "",
			starting: {},
		};
		return panelRows(view, ui).find((r) => r.kind === "notes");
	};

	it("is one line, not open, when the notes became short, whatever notesOpen says", () => {
		expect(rowFor("Short.", true)).toMatchObject({ open: false, h: ROW.line });
	});

	it("is open and tall when the notes have more to show and notesOpen is set", () => {
		expect(rowFor("One.\nTwo.", true)).toMatchObject({
			open: true,
			h: ROW.notesOpen,
		});
		expect(rowFor("One.\nTwo.", false)).toMatchObject({
			open: false,
			h: ROW.line,
		});
	});
});

describe("herdr roadraven mod: an agent that is asking something is not told", () => {
	it("may be told in every state but blocked", () => {
		expect(mayTell({ address: "t1", status: "blocked" })).toBe(false);
		for (const status of ["idle", "working", "done", "unknown"]) {
			expect(mayTell({ address: "t1", status })).toBe(true);
		}
	});
});

describe("herdr roadraven mod: Run labels the new terminal of the tab it asked for", () => {
	const spaces = [
		{
			tabs: [
				{ id: "s-1", name: "work" },
				{ id: "s-2", name: "rr-build-it" },
			],
		},
	];
	const panes = [
		{ pane: "p1", terminal: "t1", tab: "s-1" },
		{ pane: "p2", terminal: "t2", tab: "s-2" },
		{ pane: "p3", terminal: "t3", tab: "s-1" },
	];
	const terminals = [{ address: "t1" }, { address: "t2" }, { address: "t3" }];
	const pick = (before: string[]) =>
		newTerminalOfTab({
			before: new Set(before),
			terminals,
			panes,
			spaces,
			tabName: "rr-build-it",
		});

	it("chooses the new terminal in the asked tab", () => {
		expect(pick(["t1"])).toBe("t2");
	});

	it("never chooses a new terminal in another tab", () => {
		expect(pick(["t1", "t2"])).toBeNull();
	});

	it("gives null when no terminal is new", () => {
		expect(pick(["t1", "t2", "t3"])).toBeNull();
	});
});

describe("herdr roadraven mod: an agent of another roadmap or another repo is not tied", () => {
	const FILE = "C:/Work/Road/v.json";
	const items = flatten(
		[
			node("phase-1", "in-progress"),
			node("m", "in-progress", { git: { branch: "main" } }),
		],
		[],
	);
	const agent = { address: "t10", pane: "p10", status: "working" };
	const pane = (cwd: string | null) => ({
		pane: "p10",
		terminal: "t10",
		branch: "main",
		cwd,
	});
	const term = (labels: Record<string, string>) => [{ address: "t10", labels }];
	const tie = (
		terminals: { address: string; labels?: Record<string, string> }[],
		cwd: string | null,
		filePath: string | null = FILE,
	) => tieAgents([agent], items, terminals, [pane(cwd)], filePath)[0];

	it("ties no label that another roadmap's file stamped, and falls back to no branch", () => {
		const t = term({
			"roadraven.node": "phase-1",
			[FILE_LABEL]: "C:/Other/v.json",
		});
		expect(tie(t, "C:/Work/Road")).toEqual({
			address: "t10",
			itemId: null,
			via: null,
		});
	});

	it("ties a label that this roadmap's file stamped, compared without case or backslashes", () => {
		const t = term({
			"roadraven.node": "phase-1",
			[FILE_LABEL]: "c:\\work\\road\\V.JSON",
		});
		expect(tie(t, null)?.itemId).toBe("phase-1");
	});

	it("ties a label with no file stamp as before", () => {
		expect(tie(term({ "roadraven.node": "phase-1" }), null)?.itemId).toBe(
			"phase-1",
		);
	});

	it("ties a branch when the pane's cwd is the roadmap's folder or inside it", () => {
		expect(tie([], "C:/Work/Road")?.itemId).toBe("m");
		expect(tie([], "c:\\work\\ROAD\\sub\\deeper")?.itemId).toBe("m");
	});

	it("gives no branch tie for a cwd in another repo, a sibling folder with the same prefix, or none", () => {
		expect(tie([], "C:/Work/Other")?.itemId).toBeNull();
		expect(tie([], "C:/Work/Road2")?.itemId).toBeNull();
		expect(tie([], null)?.itemId).toBeNull();
	});

	it("gives no branch tie for an untitled roadmap", () => {
		expect(tie([], "C:/Work/Road", null)?.itemId).toBeNull();
	});
});

// The docked panel and its button are two copies of the mod in the layout, told apart by a
// role prop; the recipe tells an installing agent to add exactly these two nodes.
describe("herdr roadraven mod: the button, the docked panel and their layout nodes", () => {
	it("reads a copy's role from its own props", () => {
		expect(roleOf({ role: "toggle" })).toBe("toggle");
		expect(roleOf({ role: "panel", dataDir: "/tmp/rr" })).toBe("panel");
		expect(roleOf(undefined)).toBeNull();
		expect(roleOf(null)).toBeNull();
		expect(roleOf({})).toBeNull();
		expect(roleOf({ role: "sidebar" })).toBeNull();
		expect(roleOf({ role: 1 })).toBeNull();
	});

	it("tells a shown node from a hidden one, one under a hidden ancestor, and an absent one", () => {
		const tree = {
			id: "root",
			type: "row",
			children: [
				{
					id: "sheet",
					type: "row",
					children: [
						{ id: "main", type: "block" },
						{ id: "roadraven", type: "block" },
					],
				},
				{ id: "gone", type: "block", hidden: true },
				{
					id: "folded",
					type: "column",
					hidden: true,
					children: [{ id: "inside", type: "block" }],
				},
				{ id: "back", type: "block", hidden: false },
			],
		};
		expect(nodeState(tree, "roadraven")).toBe("shown");
		expect(nodeState(tree, "back")).toBe("shown");
		expect(nodeState(tree, "gone")).toBe("hidden");
		expect(nodeState(tree, "inside")).toBe("hidden");
		expect(nodeState(tree, "nowhere")).toBe("absent");
		expect(nodeState(null, "roadraven")).toBe("absent");
		expect(nodeState(undefined, "roadraven")).toBe("absent");
	});

	it("names the two layout nodes the recipe adds", () => {
		expect(PANEL_NODE_ID).toBe("roadraven");
		expect(TOGGLE_NODE_ID).toBe("roadraven-toggle");
		expect(PANEL_NODE).toEqual({
			id: "roadraven",
			type: "block",
			content: { mod: "roadraven", props: { role: "panel" } },
			size: { px: 360 },
			min: 280,
			max: 900,
		});
		expect(TOGGLE_NODE).toEqual({
			id: "roadraven-toggle",
			type: "block",
			content: { mod: "roadraven", props: { role: "toggle" } },
			size: { px: 118 },
		});
		expect(roleOf(PANEL_NODE.content.props)).toBe("panel");
		expect(roleOf(TOGGLE_NODE.content.props)).toBe("toggle");
	});

	it("leaves the placing to the layout: mod.json says place none", () => {
		const modJson = JSON.parse(readFileSync(join(MOD, "mod.json"), "utf8"));
		expect(modJson.place).toBe("none");
	});

	it("puts exactly those two nodes into the recipe's JSON blocks", () => {
		const recipe = readFileSync(
			join(ROOT, "herdr/roadraven-mod/RECIPE.md"),
			"utf8",
		);
		const blocks = [...recipe.matchAll(/```json\n([\s\S]*?)```/g)]
			.map((m) => m[1] ?? "")
			.filter((b) => /"mod":\s*"roadraven"/.test(b))
			.map((b) => JSON.parse(b));
		expect(blocks).toContainEqual(PANEL_NODE);
		expect(blocks).toContainEqual(TOGGLE_NODE);
		for (const b of blocks) expect([PANEL_NODE, TOGGLE_NODE]).toContainEqual(b);
	});
});

// The layout entry (herdr/roadraven) is Herdr's own main layout with the two nodes added, plus
// a copy of the mod. This pins that copy to the mod entry and the two additions to the constants.
describe("herdr roadraven layout entry: the layout and the mod it ships", () => {
	type LayoutNode = {
		id: string;
		type: string;
		size?: unknown;
		content?: { mod?: string; tab?: string };
		children?: LayoutNode[];
	};
	const filesUnder = (dir: string) =>
		(readdirSync(dir, { recursive: true }) as string[])
			.filter((f) => statSync(join(dir, f)).isFile())
			.map((f) => f.replaceAll("\\", "/"))
			.sort();
	const walk = (n: LayoutNode): LayoutNode[] => [
		n,
		...(n.children ?? []).flatMap(walk),
	];
	const loadAll = () =>
		walk(
			JSON.parse(
				readFileSync(
					join(ROOT, "herdr/roadraven/layouts/roadraven.json"),
					"utf8",
				),
			) as LayoutNode,
		);

	it("holds the same files, byte for byte, as the mod entry", () => {
		const entry = join(ROOT, "herdr/roadraven/mods/roadraven");
		const files = filesUnder(MOD);
		expect(filesUnder(entry)).toEqual(files);
		for (const f of files)
			expect(
				readFileSync(join(entry, f)).equals(readFileSync(join(MOD, f))),
			).toBe(true);
	});

	it("adds the panel as the last child of the row that holds the active tab", () => {
		const all = loadAll();
		const copies = all.filter((n) => n.content?.mod === "roadraven");
		expect(copies).toHaveLength(2);
		const panel = all.find((n) => n.id === PANEL_NODE_ID);
		expect(panel).toEqual(PANEL_NODE);
		const holder = all.find((n) =>
			n.children?.some((c) => c.content?.tab === "active"),
		);
		expect(holder?.type).toBe("row");
		expect(holder?.children?.at(-1)).toEqual(PANEL_NODE);
	});

	it("puts the button before the tab bar in a row that takes the tab bar's place", () => {
		const row = loadAll().find((n) => n.id === "roadraven-tabs-row");
		expect(row?.type).toBe("row");
		expect(row?.size).toHaveProperty("px");
		expect(row?.children).toHaveLength(2);
		expect(row?.children?.[0]).toEqual(TOGGLE_NODE);
		expect(row?.children?.[1]?.content?.mod).toBe("sheet-tabs");
		expect(row?.children?.[1]?.size).toEqual({ weight: 1 });
	});
});
