/**
 * GSD (get-shit-done): .planning/ROADMAP.md lists milestones and phases, each
 * phase directory holds NN-MM-PLAN.md files, and a plan is finished when its
 * NN-MM-SUMMARY.md exists. STATE.md points at the phase being worked on.
 */
import { inner, stripSpans } from "../text";
import type {
	Category,
	PlanFile,
	PlanNode,
	PlanReader,
	PlanResult,
	PlanStatus,
} from "../types";

const STATUS = {
	open: ["not-started", "Not started", "open"],
	planned: ["planned", "Planned", "open"],
	active: ["in-progress", "In progress", "active"],
	blocked: ["blocked", "Blocked", "waiting"],
	deferred: ["deferred", "Deferred", "waiting"],
	human: ["human_needed", "Human needed", "waiting"],
	gaps: ["gaps_found", "Gaps found", "waiting"],
	done: ["complete", "Complete", "done"],
	shipped: ["shipped", "Shipped", "done"],
} as const satisfies Record<string, readonly [string, string, Category]>;
type Status = keyof typeof STATUS;

const PLAN_FILE =
	/(?:^|\/)\.planning\/(?:ROADMAP\.md|STATE\.md|MILESTONES\.md|milestones\/[^/]+-ROADMAP\.md|milestones\/[^/]+\/ROADMAP\.md|milestones\/[^/]+\/phases\/[^/]+\/(?:[^/]*-)?(?:PLAN|SUMMARY|VERIFICATION)\.md|(?:phases|milestones\/[^/]+-phases)\/[^/]+\/(?:[^/]*-)?(?:PLAN|SUMMARY|VERIFICATION)\.md|quick\/[^/]+\/(?:[^/]*-)?(?:PLAN|SUMMARY)\.md)$/;
const VENDORED = /(^|\/)(templates|fixtures|__fixtures__|testdata)\//;

const NUM = String.raw`\d+[A-Z]?(?:\.\d+)*`;
const VERSION = /\b(v[A-Z]?\d+(?:\.\d+)*|roadmap-m\d+)\b/;
const PHASE_ITEM = new RegExp(
	String.raw`^\s*[-*] \[([ xX~-])\]\s*(?:\*\*|~~)*\s*Phase\s+(${NUM})\s*(?:[:—–.-]\s*)?(.*)$`,
);
const PHASE_HEADING = new RegExp(
	String.raw`^#{2,5}\s+(?:[^\w\s]+\s*)?(?:\[[ xX]\]\s*)?Phase\s+(${NUM})\s*(?:[:—–.-]\s*)?(.*)$`,
);
const NUMBERED_HEADING = new RegExp(
	String.raw`^##\s+(${NUM})\s+([^:|]+):\s*(Done|Planned|In progress|Folded.*|Deferred.*)$`,
	"i",
);
const TABLE_ROW = new RegExp(
	String.raw`^\|\s*(?:\*\*)?(?:Phase\s+)?(${NUM})(?:[.:]\s+|\s+[—–-]\s+)([^|]+)\|(.*)\|\s*$`,
);
const PLAN_ITEM = new RegExp(
	String.raw`^\s*[-*] \[([ xX])\]\s*(?:\*\*)?(?:Plan\s+)?(${NUM}-\d+)(?:-PLAN(?:\.md)?)?(?![\w.])(?:\*\*)?\s*(?:[:—–-]\s*)?(.*)$`,
);

/** "02.01" and "2.1" are the same phase. */
const num = (s: string) => s.replace(/(^|[.-])0+(?=\d)/g, "$1");

/** A name without markup, trailing description, counts, dates or state. */
function clean(raw: string): string {
	const bold = raw.indexOf("**");
	const head = bold > 0 ? raw.slice(0, bold) : raw;
	return head
		.replace(/<!--.*?-->/g, "")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*`~]|\uFE0F|\p{Extended_Pictographic}/gu, "")
		.replace(/^[\s:.-]+/, "")
		.split(/\s+(?:[—–]|--)\s+|\s-\s|\s\|\s/)[0]
		.replace(
			/\s*[([][^()[\]]*(?:plans?|complete|shipped|done|progress|planned|inserted|deferred|phases?|\d{4}-\d\d)[^()[\]]*[)\]]/gi,
			"",
		)
		.replace(/\s*[:,-]?\s*\b(?:SHIPPED|COMPLETED?|IN PROGRESS)\b.*$/, "")
		.replace(/[\s:.-]+$/, "")
		.trim();
}

/** The status a word or marker states, if it states one. */
function stated(text: string): Status | undefined {
	if (/deferred|folded|skipped|cut\b|⏸/i.test(text)) return "deferred";
	if (/blocked/i.test(text)) return "blocked";
	if (/in[ -]progress|executing|🚧|🔄|\bactive\b/i.test(text)) return "active";
	if (/not[ -]started|⬜/i.test(text)) return "open";
	if (/shipped|✅/i.test(text)) return "shipped";
	if (/\b(complete[d]?|done|closed|merged)\b/i.test(text)) return "done";
	if (/planned|📋/i.test(text)) return "planned";
	return undefined;
}

const isDone = (s?: Status) => s === "done" || s === "shipped";

interface Plan {
	stem: string;
	title?: string;
	ticked?: boolean;
	hasPlan?: boolean;
	summary?: string;
	/** The file that names it: its own PLAN file, else what listed it. */
	source?: string;
	steps: { title: string; gate: boolean }[];
}
interface Phase {
	num: string;
	milestone?: string;
	name?: string;
	ticked?: boolean;
	said?: Status;
	verdict?: Status;
	archived?: boolean;
	goal?: string;
	source?: string;
	plans: Map<string, Plan>;
}
interface Milestone {
	id: string;
	name: string;
	said?: Status;
	range?: [number, number];
	source?: string;
}
interface Project {
	root: string;
	title?: string;
	phases: Phase[];
	milestones: Map<string, Milestone>;
	quick: Map<string, Plan>;
	current?: { phase: string; plan?: number };
	/** The file being read. */
	file?: string;
}

function phaseOf(p: Project, n: string, milestone?: string): Phase {
	const id = num(n);
	let phase = p.phases.find(
		(x) =>
			x.num === id && (!milestone || !x.milestone || x.milestone === milestone),
	);
	if (!phase) {
		phase = { num: id, plans: new Map(), source: p.file };
		p.phases.push(phase);
	}
	phase.milestone ??= milestone;
	return phase;
}

function planOf(plans: Map<string, Plan>, stem: string): Plan {
	let plan = plans.get(stem);
	if (!plan) {
		plan = { stem, steps: [] };
		plans.set(stem, plan);
	}
	return plan;
}

function milestoneSaid(text: string): Status | undefined {
	if (/\[[xX]\]/.test(text)) return "shipped";
	// Only markers count: a description may mention deferred or planned work.
	const marks = text.match(
		/✅|🚧|📋|⏸|\([^)]*\)|SHIPPED|CLOSED|IN PROGRESS|(?:shipped|closed) \d{4}/g,
	);
	return stated(marks?.join(" ") ?? "");
}

function milestoneOf(p: Project, id: string): Milestone {
	const m = p.milestones.get(id) ?? { id, name: id, source: p.file };
	p.milestones.set(id, m);
	return m;
}

function addMilestone(p: Project, text: string): string | undefined {
	const id = VERSION.exec(text)?.[1];
	if (!id) return undefined;
	const plain = text.replace(/^[\s#>*-]*(\[[ xX]\])?/, "");
	const m = milestoneOf(p, id);
	if (m.name === id) m.name = clean(plain.replace(/\*\*/g, "")) || id;
	m.said ??= milestoneSaid(text);
	const range = /Phases?\s+(\d+)\s*[-–—]\s*(\d+)/i.exec(text);
	if (range) m.range ??= [Number(range[1]), Number(range[2])];
	return id;
}

interface Scan {
	p: Project;
	milestone?: string;
	/** Set while reading an archived milestone's roadmap. */
	archive?: string;
	phase?: Phase;
}

function phaseItem(s: Scan, line: string): boolean {
	const m = PHASE_ITEM.exec(line);
	if (!m) return false;
	const phase = phaseOf(s.p, m[2], s.milestone);
	phase.name ||= clean(m[3].replace(/^\*\*/, ""));
	phase.ticked = phase.ticked || /x/i.test(m[1]);
	if (!phase.ticked)
		phase.said ??= stated(m[3].match(/\(([^)]*)\)/)?.[1] ?? "");
	return true;
}

function phaseHeading(s: Scan, line: string): boolean {
	const numbered = NUMBERED_HEADING.exec(line);
	const m = numbered ?? PHASE_HEADING.exec(line);
	if (!m) return false;
	const phase = phaseOf(s.p, m[1], s.milestone);
	phase.name ||= clean(m[2]);
	const said = stated(numbered ? m[3] : (m[2].match(/\(.*\)|✅.*/)?.[0] ?? ""));
	if (said) phase.said ??= said;
	s.phase = phase;
	return true;
}

function tableRow(s: Scan, line: string): boolean {
	const m = TABLE_ROW.exec(line);
	if (!m) return false;
	const cells = m[3].split("|").map((c) => c.trim());
	const version = cells.map((c) => VERSION.exec(c)?.[0]).find(Boolean);
	const phase = phaseOf(s.p, m[1], s.milestone ?? version);
	phase.name ||= clean(m[2]);
	// The status column is the short cell that is a state word, not a note.
	const word = cells.find((c) => c.length < 40 && stated(c));
	if (word) phase.said ??= stated(word);
	return true;
}

function planItem(s: Scan, line: string): boolean {
	const m = PLAN_ITEM.exec(line);
	if (!m) return false;
	const stem = num(m[2]);
	const phase = phaseOf(
		s.p,
		stem.split("-")[0],
		s.milestone ?? s.phase?.milestone,
	);
	const plan = planOf(phase.plans, stem);
	plan.source ??= s.p.file;
	plan.title ||= clean(m[3].replace(/^\(wave[^)]*\)\s*[—–-]?\s*/i, ""));
	plan.ticked = plan.ticked || /x/i.test(m[1]);
	return true;
}

/** Headings, <summary> lines and list items that name a milestone. */
function milestoneLine(s: Scan, line: string): void {
	const heading = /^(#{2,4})\s/.exec(line);
	const summary = line.includes("<summary>");
	const item = /^\s*[-*] .{0,12}\*\*[^*]*\*\*|^\s*- \[[ xX]\] /.test(line);
	if (line.includes("</details>")) s.milestone = s.archive;
	else if (heading || summary) {
		const id = addMilestone(s.p, line.replace(/<\/?summary>/g, ""));
		if (id) s.milestone = id;
		else if (heading?.[1] === "##") s.milestone = s.archive;
	} else if (item && VERSION.test(line.slice(0, 30))) addMilestone(s.p, line);
}

function goalLine(s: Scan, line: string): void {
	const goal = /^\*\*Goal\*?\*?:?\*?\*?:?\s*(.+)/.exec(line);
	if (goal && s.phase) s.phase.goal ??= goal[1];
}

/** Lines outside fenced code and comments. */
function prose(text: string): string[] {
	return stripSpans(text, "<!--", "-->")
		.replace(/^(```|~~~)[\s\S]*?^\1/gm, "")
		.split(/\r?\n/);
}

function readRoadmap(p: Project, text: string, archive?: string): void {
	const s: Scan = { p, archive, milestone: archive };
	for (const line of prose(text)) {
		if (planItem(s, line) || phaseItem(s, line)) continue;
		if (phaseHeading(s, line) || tableRow(s, line)) continue;
		milestoneLine(s, line);
		goalLine(s, line);
	}
	if (archive) return;
	p.title = /^#\s+(?:Roadmap\s*[:—–-]\s*)?(.+)$/im.exec(text)?.[1];
}

function readState(p: Project, text: string): void {
	const phase =
		new RegExp(
			String.raw`^\*{0,2}(?:Current )?Phase:?\*{0,2}:?\s*(${NUM})\b(.*)$`,
			"im",
		).exec(text) ??
		new RegExp(String.raw`^current_phase:\s*"?(${NUM})\b()`, "m").exec(text);
	const status = /^\*{0,2}Status:?\*{0,2}:?\s*(.+)$/im.exec(text)?.[1] ?? "";
	const running = /execut|in[ _-]progress|verifying/i;
	if (!phase || !(running.test(status) || running.test(phase[2]))) return;
	const plan = /^\*{0,2}(?:Current )?Plan:?\*{0,2}:?\s*(\d+)/im.exec(text)?.[1];
	p.current = { phase: num(phase[1]), plan: plan ? Number(plan) : undefined };
}

function frontmatter(text: string, field: string): string | undefined {
	const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
	return block?.match(
		new RegExp(String.raw`^${field}:\s*["']?([\w-]+)`, "m"),
	)?.[1];
}

/** The `<task …>` blocks, each from its opening line to its closing one. */
function taskBlocks(text: string): { attrs: string; body: string }[] {
	const out: { attrs: string; body: string }[] = [];
	let open: { attrs: string; lines: string[] } | undefined;
	for (const line of text.split("\n")) {
		const tag = line.trimStart();
		const attrs = /^<task\b([^>]*)>/.exec(tag)?.[1];
		if (attrs !== undefined) open = { attrs, lines: [] };
		else if (open && tag.startsWith("</task>")) {
			out.push({ attrs: open.attrs, body: open.lines.join("\n") });
			open = undefined;
		} else open?.lines.push(line);
	}
	return out;
}

const NAMED_BY = ["name", "what-built", "decision"];

function steps(text: string): Plan["steps"] {
	const out: Plan["steps"] = [];
	for (const { attrs, body } of taskBlocks(text)) {
		const name = NAMED_BY.map((t) => inner(body, `<${t}>`, `</${t}>`)).find(
			(found) => found !== undefined,
		);
		const title = name
			?.trim()
			.split("\n")[0]
			.replace(/^Task\s+[\w.]+\s*[:—–-]\s*/i, "");
		if (title) out.push({ title, gate: attrs.includes("checkpoint") });
	}
	return out;
}

const heading = (text: string) => {
	const h = /^#\s+(.+)$/m.exec(text)?.[1];
	const name =
		h && clean(h.replace(/^.*?(?:Plan|PLAN)\b[\s\d.A-Z-]*[:—–]\s*/, ""));
	return name && !/^(plan|summary)$|^phase\s+\d/i.test(name) ? name : undefined;
};

/** A PLAN file is where a plan is edited, whatever listed it first. */
function nameSource(plan: Plan, kind: string, file: string | undefined): void {
	if (kind === "PLAN") plan.source = file;
	else plan.source ??= file;
}

function readPlanDoc(plan: Plan, kind: string, text: string): void {
	if (kind === "SUMMARY") {
		plan.summary = frontmatter(text, "status") ?? "complete";
		return;
	}
	plan.hasPlan = true;
	plan.steps = steps(text);
	const objective = /<objective>\s*([^\n]+)/.exec(text)?.[1];
	plan.title ||= heading(text) ?? (objective && clean(objective).slice(0, 100));
}

function readVerification(phase: Phase, text: string): void {
	const status = frontmatter(text, "status");
	if (status === "human_needed") phase.verdict = "human";
	if (status === "gaps_found") phase.verdict = "gaps";
}

const PHASE_PATH = new RegExp(
	String.raw`^(?:phases|milestones\/([^/]+)-phases)\/(?:[A-Z]{1,8}-)?(${NUM})(?:-([^/]*))?\/(?:(.*)-)?(PLAN|SUMMARY|VERIFICATION)\.md$`,
);

/** "01-SUMMARY.md" beside numbered plans sums up the phase, not a plan. */
function phaseSummary(phase: Phase, id: string, stem?: string): boolean {
	return !!stem && !/\d-\d/.test(id) && !phase.plans.has(id);
}

/** The phase a phases/NN-slug directory stands for. */
function dirPhase(p: Project, n: string, slug?: string, milestone?: string) {
	const phase = phaseOf(p, n, milestone);
	phase.archived ||= milestone !== undefined;
	phase.name ||= slug?.replace(/-/g, " ");
	return phase;
}

function readPhaseFile(p: Project, m: RegExpExecArray, text: string): void {
	const [, milestone, n, slug, stem, kind] = m;
	const phase = dirPhase(p, n, slug, milestone);
	if (kind === "VERIFICATION") {
		readVerification(phase, text);
		return;
	}
	const id = num(stem ?? n);
	if (kind === "SUMMARY" && phaseSummary(phase, id, stem)) return;
	const short = /^\d[\w.]*-\d+/.exec(id)?.[0] ?? id;
	const plan = planOf(phase.plans, short);
	nameSource(plan, kind, p.file);
	readPlanDoc(plan, kind, text);
}

function readQuick(p: Project, path: string, text: string): boolean {
	const m = /^quick\/([^/]+)\/(?:.*-)?(PLAN|SUMMARY)\.md$/.exec(path);
	if (!m) return false;
	const plan = planOf(p.quick, m[1]);
	nameSource(plan, m[2], p.file);
	readPlanDoc(plan, m[2], text);
	plan.title = m[1].replace(/^(\d{6}-\w{3}|\d+)-/, "").replace(/-/g, " ");
	return true;
}

function readArchive(p: Project, id: string, text: string): void {
	milestoneOf(p, id).said = "shipped";
	readRoadmap(p, text, id);
}

function readMilestones(p: Project, text: string): void {
	for (const line of prose(text))
		if (line.startsWith("## ")) addMilestone(p, line);
}

const ROOT_FILES: Record<string, (p: Project, text: string) => void> = {
	"ROADMAP.md": (p, text) => readRoadmap(p, text),
	"STATE.md": readState,
	"MILESTONES.md": readMilestones,
};

/** Some repos keep a whole `.planning` layout inside each milestone's folder. */
const MILESTONE_FOLDER = /^milestones\/[^/]+\/(?=ROADMAP\.md$|phases\/)/;

function readFile(p: Project, at: string, text: string): void {
	const path = at.replace(MILESTONE_FOLDER, "");
	const archive = /^milestones\/(.+)-ROADMAP\.md$/.exec(path)?.[1];
	const phase = PHASE_PATH.exec(path);
	if (archive) readArchive(p, archive, text);
	else if (Object.hasOwn(ROOT_FILES, path)) ROOT_FILES[path](p, text);
	else if (phase) readPhaseFile(p, phase, text);
	else readQuick(p, path, text);
}

function summaryStatus(summary: string): Status {
	if (/block|fail/i.test(summary)) return "blocked";
	return /partial|progress/i.test(summary) ? "active" : "done";
}

function planStatus(plan: Plan, phase: Status, running: boolean): Status {
	if (plan.summary) return summaryStatus(plan.summary);
	if (plan.ticked || isDone(phase)) return "done";
	if (running) return "active";
	return plan.hasPlan ? "planned" : "open";
}

/** A state the roadmap or a verification report gives outright. */
function declared(phase: Phase): Status | undefined {
	if (phase.ticked) return "done";
	if (phase.said && phase.said !== "planned" && phase.said !== "open")
		return phase.said;
	return phase.archived ? "done" : phase.verdict;
}

/** No roadmap entry to tick: the summaries are all there is to go by. */
function unlisted(phase: Phase): boolean {
	return phase.said === undefined && phase.ticked === undefined;
}

function phaseStatus(phase: Phase, current: boolean): Status {
	const given = declared(phase);
	if (given) return given;
	const plans = [...phase.plans.values()];
	const finished = plans.filter((x) => x.summary || x.ticked).length;
	if (unlisted(phase) && plans.length && finished === plans.length)
		return "done";
	if (current || finished > 0) return "active";
	return phase.said ?? (plans.length ? "planned" : "open");
}

const node = (
	title: string,
	status: Status,
	type: string,
	rest: Partial<PlanNode> = {},
): PlanNode => ({ title, status: STATUS[status][0], type, ...rest });

function planNode(plan: Plan, status: Status, stableKey: string): PlanNode {
	const title = plan.title || `Plan ${plan.stem}`;
	const children = plan.steps.map((s) =>
		node(s.title, isDone(status) ? "done" : "open", s.gate ? "gate" : "step"),
	);
	const source = plan.source;
	return node(title, status, "plan", {
		key: plan.stem,
		stableKey,
		source,
		children,
	});
}

const byNumber = (a: { num: string }, b: { num: string }) =>
	a.num.localeCompare(b.num, "en", { numeric: true });

function phaseNode(p: Project, phase: Phase): PlanNode {
	const current = p.current?.phase === phase.num && !phase.archived;
	const status = phaseStatus(phase, current);
	const plans = [...phase.plans.values()].sort((a, b) =>
		a.stem.localeCompare(b.stem, "en", { numeric: true }),
	);
	const children = plans.map((plan) => {
		const running =
			current && Number(plan.stem.split("-").pop()) === p.current?.plan;
		return planNode(
			plan,
			planStatus(plan, status, running),
			`plan:${plan.stem}`,
		);
	});
	return node(phase.name || `Phase ${phase.num}`, status, "phase", {
		key: phase.num,
		notes: phase.goal,
		source: phase.source,
		children,
	});
}

/** The status of a group nothing states one for. */
function together(children: PlanNode[]): Status {
	const done = [STATUS.done[0], STATUS.shipped[0]] as string[];
	if (children.length && children.every((c) => done.includes(c.status)))
		return "done";
	const started = children.some(
		(c) => done.includes(c.status) || c.status === STATUS.active[0],
	);
	return started ? "active" : "open";
}

function milestoneFor(p: Project, phase: Phase): string | undefined {
	if (phase.milestone) return phase.milestone;
	const n = Number.parseInt(phase.num, 10);
	return [...p.milestones.values()].find(
		(m) => m.range && n >= m.range[0] && n <= m.range[1],
	)?.id;
}

/** Later archives often list earlier milestones' phases again: keep the first. */
function distinct(phases: Phase[]): Phase[] {
	const seen = new Map<string, Phase>();
	return phases.filter((phase) => {
		const id = `${phase.num}|${phase.name?.toLowerCase()}`;
		const first = seen.get(id);
		if (!first) seen.set(id, phase);
		else
			for (const [k, v] of phase.plans)
				first.plans.set(k, first.plans.get(k) ?? v);
		return !first;
	});
}

function milestoneNodes(p: Project): PlanNode[] {
	const groups = new Map<string | undefined, PlanNode[]>();
	for (const id of p.milestones.keys()) groups.set(id, []);
	for (const phase of distinct(p.phases).sort(byNumber)) {
		const id = milestoneFor(p, phase);
		groups.set(id, [...(groups.get(id) ?? []), phaseNode(p, phase)]);
	}
	const out: PlanNode[] = [];
	for (const [id, children] of groups) {
		const m = id === undefined ? undefined : p.milestones.get(id);
		if (!m) out.push(...children);
		else
			out.push(
				node(m.name, m.said ?? together(children), "milestone", {
					key: m.id,
					stableKey: `milestone:${m.id}`,
					source: m.source,
					children,
				}),
			);
	}
	return out;
}

function projectNodes(p: Project): PlanNode[] {
	const nodes = milestoneNodes(p);
	if (p.quick.size) {
		const children = [...p.quick].map(([id, q]) =>
			planNode(q, planStatus(q, "open", false), `quick:${id}`),
		);
		nodes.push(
			node("Quick tasks", together(children), "milestone", {
				stableKey: "quick",
				children,
			}),
		);
	}
	// A project with nothing listed yet still shows up, under its own name.
	if (!nodes.length)
		nodes.push(node(clean(p.title ?? "") || "Roadmap", "open", "milestone"));
	return nodes;
}

function projects(files: PlanFile[]): Project[] {
	const byRoot = new Map<string, Project>();
	// The live roadmap is read first, so its names and grouping win.
	const rank = (path: string) =>
		path.endsWith(".planning/ROADMAP.md") ? 0 : 1;
	const order = (a: PlanFile, b: PlanFile) =>
		rank(a.path) - rank(b.path) ||
		a.path.localeCompare(b.path, "en", { numeric: true });
	for (const file of [...files].sort(order)) {
		const at = file.path.lastIndexOf(".planning/");
		const root = file.path.slice(0, at);
		let p = byRoot.get(root);
		if (!p) {
			p = { root, phases: [], milestones: new Map(), quick: new Map() };
			byRoot.set(root, p);
		}
		p.file = file.path;
		readFile(p, file.path.slice(at + ".planning/".length), file.text);
	}
	return [...byRoot.values()].sort((a, b) => a.root.localeCompare(b.root));
}

function read(files: PlanFile[]): PlanResult {
	const all = projects(files);
	const nodes = all.flatMap((p) => {
		const source = `${p.root}.planning/ROADMAP.md`;
		// The roadmap stands for what no one file named (a group, an empty one).
		const own = projectNodes(p).map((n) => ({
			...n,
			source: n.source ?? source,
		}));
		if (all.length === 1) return own;
		const title = p.root.replace(/\/$/, "") || "(repository root)";
		return [
			node(title, together(own), "milestone", {
				stableKey: `root:${p.root}`,
				children: own,
			}),
		];
	});
	const statuses: PlanStatus[] = Object.values(STATUS).map(
		([id, label, category]) => ({ id, label, category }),
	);
	return { nodes, statuses, problems: [] };
}

export const gsdReader: PlanReader = {
	format: "gsd",
	label: "GSD",
	matches: (path) => PLAN_FILE.test(path) && !VENDORED.test(path),
	read,
};
