/**
 * GSD (@opengsd/gsd-core, before that get-shit-done-cc), checked against
 * gsd-core 1.26.0; `path:line` notes below are its source at tag v1.26.0.
 * .planning/ROADMAP.md lists milestones and phases, each phase folder holds
 * its PLAN files, a plan is finished when its SUMMARY exists, and a phase is
 * complete when its VERIFICATION report says `passed`. STATE.md points at the
 * phase being worked on. With workstreams, every
 * .planning/workstreams/<name>/ holds such a plan of its own.
 */
import { posix } from "node:path";
import { inner, stripSpans } from "../text";
import type {
	Category,
	PlanFile,
	PlanNode,
	PlanReader,
	PlanResult,
	PlanStatus,
} from "../types";

/** The tool's own words where it has one (src/phase-status.cts:42-50, 73-79). */
const STATUS = {
	open: ["not-started", "Not started", "open"],
	planned: ["planned", "Planned", "open"],
	active: ["in-progress", "In progress", "active"],
	executed: ["executed", "Executed", "active"],
	review: ["needs-review", "Needs review", "waiting"],
	blocked: ["blocked", "Blocked", "waiting"],
	deferred: ["deferred", "Deferred", "waiting"],
	done: ["complete", "Complete", "done"],
	shipped: ["shipped", "Shipped", "done"],
} as const satisfies Record<string, readonly [string, string, Category]>;
type Status = keyof typeof STATUS;

const PLANNING = ".planning/";
const WORKSTREAM = /^workstreams\/([^/]+)\//;
/** What every workstream shares (src/workstream.cts:102-107). */
const SHARED = /^(?:config\.json|todos\/pending\/[^/]+\.md)$/;
const OWN =
	/^(?:(?:ROADMAP|STATE|MILESTONES)\.md|milestones\/[^/]+-ROADMAP\.md|seeds\/SEED-[^/]+\.md|quick\/[^/]+\/(?:[^/]*-)?(?:PLAN|SUMMARY)\.md)$/;
const PHASE_PATH =
	/^(?:phases|milestones\/([^/]+)-phases)\/([^/]+)\/((?:plans\/)?[^/]+\.md)$/;
/** Some repos keep a whole `.planning` layout inside each milestone's folder. */
const MILESTONE_FOLDER = /^milestones\/[^/]+\/(?=ROADMAP\.md$|phases\/)/;
const VENDORED = /(^|\/)(templates|fixtures|__fixtures__|testdata)\//;

const NUM = String.raw`\d+[A-Z]?(?:\.\d+)*`;
const VERSION = /\b(v[A-Z]?\d+(?:\.\d+)*|roadmap-m\d+)\b/;
/** "Phase 2", "Phase 2-01" and "[TL.01] 02" (src/phase-id.cts:77-79, 246-247). */
const PHASE_REF = String.raw`(?:\[([A-Z][A-Z0-9_]*\.\d{2,})\]\s*(?:Phase\s+)?|Phase\s+)(${NUM}(?:-\d+)*)\s*(?:[:—–.-]\s*)?(.*)$`;
/** "Phase PAY: …", only where config.json says `phase_naming: custom` (src/phase-id.cts:1787-1800). */
const CUSTOM_REF = /^Phase[ \t]+([^ \t:]+)[ \t]*:\s*(.*)$/;
const ITEM = /^\s*[-*] \[([ xX~-])\]\s*(?:\*\*|~~)*\s*/;
const HEADING = /^#{2,5}\s+(?:[^\w\s[]+\s*)?(?:\[[ xX]\]\s*)?/;
const NUMBERED_HEADING = new RegExp(
	String.raw`^##\s+(${NUM})\s+([^:|]+):\s*(Done|Planned|In progress|Folded.*|Deferred.*)$`,
	"i",
);
const PLAN_ITEM = new RegExp(
	String.raw`^\s*[-*] \[([ xX])\]\s*(?:\*\*)?(?:Plan\s+)?((?:\S*[-/])?PLAN(?:-\S+)?\.md|${NUM}(?:-\d+)+)(?![\w.])(?:\*\*)?\s*(?:[:—–-]\s*)?(.*)$`,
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
			/\s*[([][^()[\]]*(?:plans?|complete|shipped|done|progress|planned|inserted|deferred|backlog|phases?|\d{4}-\d\d)[^()[\]]*[)\]]/gi,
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
	/** The tool's id: the file name without "-PLAN.md" (src/plan-document.cts:350). */
	id: string;
	title?: string;
	/** Its PLAN file, as the phase folder names it. */
	file?: string;
	/** What its own SUMMARY says, for a plan outside the phase folders. */
	summary?: string;
	source?: string;
	steps: { title: string; gate: boolean }[];
}
/** A plan as a roadmap lists it. */
interface Listed {
	title?: string;
	ticked: boolean;
	source?: string;
}
interface Phase {
	/** What tells it from its milestone's other phases: "2", "2-1", "tl.1-2", "pay". */
	key: string;
	/** The number STATE.md knows it by. */
	num: string;
	custom?: boolean;
	milestone?: string;
	name?: string;
	/** A roadmap ticks it or calls it done. */
	recorded?: boolean;
	/** The `status` of its VERIFICATION report. */
	verdict?: string;
	/** The files that report lists as covered, where it lists any. */
	covered?: string[];
	/** The folder that report lies in, from the project's root. */
	folder?: string;
	archived?: boolean;
	goal?: string;
	source?: string;
	listed: Map<string, Listed>;
	plans: Map<string, Plan>;
	/** Each SUMMARY file of its folder, and the `status` it gives. */
	summaries: Map<string, string>;
}
interface Milestone {
	id: string;
	name: string;
	said?: Status;
	range?: [number, number];
	source?: string;
}
interface Leaf {
	title: string;
	status: string;
	stableKey: string;
	source: string;
}
interface Project {
	/** The `.planning/` folder, as a path prefix. */
	planning: string;
	/** Every file handed to the reader, whichever plan it belongs to. */
	given: Set<string>;
	workstream?: string;
	/** config.json says `phase_naming: custom`. */
	custom: boolean;
	title?: string;
	phases: Phase[];
	/** The phase each folder was found to stand for. */
	dirs: Map<string, Phase>;
	milestones: Map<string, Milestone>;
	quick: Map<string, Plan>;
	/** The names STATE.md's table gives quick tasks, by id. */
	quickNames: Map<string, string>;
	todos: Leaf[];
	seeds: Leaf[];
	current?: { phase: string; plan?: number; milestone?: string };
	/** The file being read. */
	file?: string;
}

interface Ref {
	key: string;
	num: string;
	custom?: boolean;
	rest: string;
}

const REF = new RegExp(`^${PHASE_REF}`);

/** The phase a heading or list item names, after its marker. */
function phaseRef(p: Project, text: string): Ref | undefined {
	const m = REF.exec(text);
	if (m) {
		const n = num(m[2]);
		const key = (m[1] ? `${num(m[1])}-${n}` : n).toLowerCase();
		return { key, num: n, rest: m[3] };
	}
	const c = p.custom ? CUSTOM_REF.exec(text) : null;
	return c
		? { key: c[1].toLowerCase(), num: c[1], custom: true, rest: c[2] }
		: undefined;
}

function newPhase(p: Project, ref: Omit<Ref, "rest">, milestone?: string) {
	const phase: Phase = {
		key: ref.key,
		num: ref.num,
		custom: ref.custom,
		milestone,
		source: p.file,
		listed: new Map(),
		plans: new Map(),
		summaries: new Map(),
	};
	p.phases.push(phase);
	return phase;
}

function phaseOf(p: Project, ref: Omit<Ref, "rest">, milestone?: string) {
	const phase =
		p.phases.find(
			(x) =>
				x.key === ref.key &&
				(!milestone || !x.milestone || x.milestone === milestone),
		) ?? newPhase(p, ref, milestone);
	phase.milestone ??= milestone;
	return phase;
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
	const plain = text
		.replace(/^[\s#>*-]*(\[[ xX]\])?/, "")
		.replace(/\*\*/g, "")
		// "v1.0 — Foundation" is the milestone v1.0 named Foundation.
		.replace(/(\bv[A-Z]?[\d.]+)\s+[—–-]\s+(?!Phases?\s+\d)/, "$1 ");
	const m = milestoneOf(p, id);
	if (m.name === id) m.name = clean(plain) || id;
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
	/** The phase whose section or list item is being read. */
	phase?: Phase;
}

function phaseItem(s: Scan, line: string): boolean {
	const box = ITEM.exec(line);
	const ref = box && phaseRef(s.p, line.slice(box[0].length));
	if (!box || !ref) return false;
	const phase = phaseOf(s.p, ref, s.milestone);
	phase.name ||= clean(ref.rest.replace(/^\*\*/, ""));
	phase.recorded ||= /x/i.test(box[1]);
	s.phase = phase;
	return true;
}

/** The phase a heading names, and what the heading says of its state. */
function headingRef(
	p: Project,
	line: string,
): (Ref & { word?: string }) | undefined {
	const numbered = NUMBERED_HEADING.exec(line);
	if (numbered) {
		const n = num(numbered[1]);
		return { key: n, num: n, rest: numbered[2], word: numbered[3] };
	}
	const mark = HEADING.exec(line);
	const ref = mark ? phaseRef(p, line.slice(mark[0].length)) : undefined;
	return ref && { ...ref, word: ref.rest.match(/\(.*\)|✅.*/)?.[0] };
}

function phaseHeading(s: Scan, line: string): boolean {
	const ref = headingRef(s.p, line);
	if (!ref) return false;
	const phase = phaseOf(s.p, ref, s.milestone);
	phase.name ||= clean(ref.rest);
	phase.recorded ||= isDone(stated(ref.word ?? ""));
	s.phase = phase;
	return true;
}

/** "01-01-PLAN.md" is plan 01-01; any other name stays whole. */
const planId = (name: string) =>
	name.replace("-PLAN.md", "").replace("PLAN.md", "");

function planItem(s: Scan, line: string): boolean {
	const m = PLAN_ITEM.exec(line);
	if (!m) return false;
	const id = planId(m[2]);
	// A plan belongs to the section it is listed in, whatever its number says.
	const phase =
		s.phase ??
		phaseOf(
			s.p,
			{ key: num(id.split("-")[0]), num: num(id.split("-")[0]) },
			s.milestone,
		);
	const listed = phase.listed.get(num(id)) ?? { ticked: false };
	listed.source ??= s.p.file;
	listed.title ||= clean(m[3].replace(/^\(wave[^)]*\)\s*[—–-]?\s*/i, ""));
	listed.ticked ||= /x/i.test(m[1]);
	phase.listed.set(num(id), listed);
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
		if (phaseHeading(s, line)) continue;
		// Any other heading ends the phase's section.
		if (line.startsWith("#")) s.phase = undefined;
		milestoneLine(s, line);
		goalLine(s, line);
	}
	if (archive) return;
	p.title = /^#\s+(?:Roadmap\s*[:—–-]\s*)?(.+)$/im.exec(text)?.[1];
}

/** The rows the tool adds under "Quick Tasks Completed": id, then description. */
function readQuickNames(p: Project, text: string): void {
	const table = /^#+\s*Quick Tasks Completed\s*$([\s\S]*?)(?=^#|(?![\s\S]))/im;
	for (const row of table.exec(text)?.[1].split("\n") ?? []) {
		const [, id, name] = row.split("|").map((cell) => cell.trim());
		if (id && name && !/^[-:#\s]*$/.test(id)) p.quickNames.set(id, name);
	}
}

function readState(p: Project, text: string): void {
	readQuickNames(p, text);
	const phase =
		/^\*{0,2}(?:Current )?Phase:?\*{0,2}:?\s*([^\s(*]+)(.*)$/im.exec(text) ??
		/^current_phase:\s*["']?([^\s"']+)()/m.exec(text);
	const status = /^\*{0,2}Status:?\*{0,2}:?\s*(.+)$/im.exec(text)?.[1] ?? "";
	const running = /execut|in[ _-]progress|verifying/i;
	if (!phase || !(running.test(status) || running.test(phase[2]))) return;
	const plan = /^\*{0,2}(?:Current )?Plan:?\*{0,2}:?\s*(\d+)/im.exec(text)?.[1];
	p.current = {
		phase: num(phase[1]).toLowerCase(),
		plan: plan ? Number(plan) : undefined,
		milestone: frontmatter(text, "milestone"),
	};
}

const front = (text: string) => /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];

function frontmatter(text: string, field: string): string | undefined {
	return front(text)?.match(
		new RegExp(String.raw`^${field}:\s*["']?([\w.-]+)`, "m"),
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

/** A plan is named by its objective, as the tool's plan index names it. */
function readPlan(plan: Plan, text: string, file: string | undefined): void {
	plan.source = file;
	plan.steps = steps(text);
	const objective = /<objective>\s*([^\n]+)/.exec(text)?.[1].trim();
	plan.title = objective?.slice(0, 100) || heading(text);
}

/** What the tool takes a file of a phase folder for (src/plan-scan.cts:29-110). */
function kindOf(file: string): "PLAN" | "SUMMARY" | "VERIFICATION" | undefined {
	const nested = file.startsWith("plans/");
	const name = nested ? file.slice("plans/".length) : file;
	if (/-OUTLINE\.md$|\.pre-bounce\.md$|-PLAN-REVIEW\.md$/i.test(name))
		return undefined;
	if (nested) {
		if (/(?:^|-)SUMMARY-\d[^/]*\.md$/i.test(name)) return "SUMMARY";
		return /(?:^|-)PLAN-\d[^/]*\.md$/i.test(name) ? "PLAN" : undefined;
	}
	if (/(?:^|-)SUMMARY\.md$/.test(name)) return "SUMMARY";
	if (/(?:^|-)VERIFICATION\.md$/.test(name)) return "VERIFICATION";
	return /(?:^|-)PLAN(?:-\d[^/]*)?\.md$/i.test(name) ? "PLAN" : undefined;
}

const PHASE_PART = /^(?:\d{2,}[A-Z]?|\d[A-Z])(?:\.\d+)*$/i;
const PLAN_PART = /^(?:\d{2}[A-Z]?|\d[A-Z])(?:\.\d+)*$/i;

/** "01-01-scaffolding" is plan 01-01 (src/core-utils.cts:419-441). */
function canonical(stem: string): string {
	const parts = stem.split("-").filter(Boolean);
	const at = parts.findIndex((part) => PHASE_PART.test(part));
	return at >= 0 && PLAN_PART.test(parts[at + 1] ?? "")
		? `${parts[at]}-${parts[at + 1]}`
		: stem;
}

/** The SUMMARY names that complete a PLAN file (src/core-utils.cts:486-525). */
function summaryNames(file: string): string[] {
	const dir = file.startsWith("plans/") ? "plans/" : "";
	const base = file.slice(dir.length).replace(/\.md$/i, "");
	const names = [
		`${base.replace(/PLAN/i, "SUMMARY")}.md`,
		`${base}-SUMMARY.md`,
		`${canonical(base.replace(/-PLAN$/i, ""))}-SUMMARY.md`,
	];
	const legacy = /^(\d+)-PLAN-(\d+)/i.exec(base);
	if (legacy) names.push(`${legacy[1]}-${legacy[2]}-SUMMARY.md`);
	return names.map((name) => dir + name);
}

const BRACKET_DIR = /^([A-Z][A-Z0-9_]*\.\d{2,})-(\d+(?:\.\d+)?)(?:-(.*))?$/i;
const PROJECT_CODE = /^[A-Z][A-Z0-9_]*-(?=\d)/i;
/** A number, then two-digit segments: "02-01-foundation" is phase 2-01. */
const DIR_TOKEN = new RegExp(
	String.raw`^(${NUM}(?:-\d{2}(?=-|$))*)(?:-(.*))?$`,
	"i",
);

function shipped(p: Project, phase: Phase): boolean {
	const said = p.milestones.get(milestoneFor(p, phase) ?? "")?.said;
	return phase.archived === true || isDone(said);
}

/**
 * What a folder under phases/ says of itself: its phase and its slug, most
 * likely first (src/phase-id.cts:1177-1290, 1911-1935, 2032-2110).
 */
function dirReadings(p: Project, dir: string): [Omit<Ref, "rest">, string?][] {
	const bracket = BRACKET_DIR.exec(dir);
	if (bracket) {
		const n = num(bracket[2]);
		const key = `${num(bracket[1])}-${n}`.toLowerCase();
		return [[{ key, num: n }, bracket[3]]];
	}
	const lower = dir.toLowerCase();
	const out: [Omit<Ref, "rest">, string?][] = p.phases
		.filter((x) => x.custom && lower.startsWith(`${x.key}-`))
		.sort((a, b) => b.key.length - a.key.length)
		.map((x) => [x, dir.slice(x.key.length + 1)]);
	const token = DIR_TOKEN.exec(dir.replace(PROJECT_CODE, ""));
	// A folder that names no phase the tool's way is a phase of its own.
	if (!token) return [...out, [{ key: lower, num: dir }, dir]];
	const whole = num(token[1]).toLowerCase();
	out.push([{ key: whole, num: whole }, token[2]]);
	// "05-80-20-cleanup" may be phase 5 named "80/20 cleanup".
	const [first, ...more] = token[1].split("-");
	const slug = [...more, ...(token[2] ? [token[2]] : [])].join("-");
	if (more.length) out.push([{ key: num(first), num: num(first) }, slug]);
	return out;
}

/**
 * The listed phase a folder may stand for. An archived folder is a phase of
 * its milestone; a live one is a phase of the open milestones before a shipped
 * one's, and never one that an archived folder already stands for.
 */
function listedPhase(p: Project, key: string, milestone?: string) {
	const same = p.phases.filter((x) => x.key === key);
	if (milestone)
		return same.find((x) => !x.milestone || x.milestone === milestone);
	return same.find((x) => !shipped(p, x)) ?? same.find((x) => !x.archived);
}

/** The phase a phases/<folder> stands for: a listed one, else its own. */
function dirPhase(p: Project, dir: string, milestone?: string): Phase {
	const known = p.dirs.get(`${milestone}/${dir}`);
	if (known) return known;
	const readings = dirReadings(p, dir);
	const hit = readings.find(([ref]) => listedPhase(p, ref.key, milestone));
	const [ref, slug] = hit ?? readings[0];
	const phase =
		listedPhase(p, ref.key, milestone) ?? newPhase(p, ref, milestone);
	phase.milestone ??= milestone;
	phase.archived ||= milestone !== undefined;
	phase.name ||= slug?.replace(/-/g, " ");
	p.dirs.set(`${milestone}/${dir}`, phase);
	return phase;
}

/** The paths a report lists under `covered_files`, in either YAML list form. */
function coveredFiles(text: string): string[] | undefined {
	const list = front(text)?.match(/^covered_files:(.*(?:\n\s+-.*)*)/m)?.[1];
	return list?.split(/[\s"'[\],]+/).filter(Boolean);
}

/** The folder of the file being read, from the project's root. */
const folderOf = (p: Project, file: string) =>
	(p.file ?? "").slice(p.planning.length - PLANNING.length, -file.length - 1);

function readReport(
	phase: Phase,
	text: string,
	status: string,
	folder: string,
) {
	phase.verdict ??= status;
	phase.covered ??= coveredFiles(text);
	phase.folder ??= folder;
}

function readPhaseFile(p: Project, m: RegExpExecArray, text: string): void {
	const [, milestone, dir, file] = m;
	const kind = kindOf(file);
	if (!kind) return;
	const phase = dirPhase(p, dir, milestone);
	const status = frontmatter(text, "status")?.toLowerCase() ?? "";
	if (kind === "VERIFICATION")
		readReport(phase, text, status, folderOf(p, file));
	else if (kind === "SUMMARY") phase.summaries.set(file, status);
	// A superseded plan is no plan of the phase any more (src/plan-scan.cts:58-78).
	else if (status !== "superseded") {
		const plan: Plan = { id: planId(file), file, steps: [] };
		readPlan(plan, text, p.file);
		phase.plans.set(plan.id, plan);
	}
}

function readQuick(p: Project, path: string, text: string): void {
	const m = /^quick\/([^/]+)\/(?:.*-)?(PLAN|SUMMARY)\.md$/.exec(path);
	if (!m) return;
	const plan = p.quick.get(m[1]) ?? { id: m[1], steps: [] };
	p.quick.set(m[1], plan);
	if (m[2] === "PLAN") readPlan(plan, text, p.file);
	else {
		plan.summary = frontmatter(text, "status") ?? "complete";
		plan.source ??= p.file;
	}
}

function readArchive(p: Project, id: string, text: string): void {
	milestoneOf(p, id).said = "shipped";
	readRoadmap(p, text, id);
}

function readMilestones(p: Project, text: string): void {
	for (const line of prose(text))
		if (line.startsWith("## ")) addMilestone(p, line);
}

/** A pending todo, titled as `list-todos` titles it (src/commands.cts:253-290). */
function readTodo(p: Project, path: string, text: string): void {
	const title = /^title:\s*(.+)$/m.exec(text)?.[1].trim() || "Untitled";
	const stableKey = `todo:${path.slice(path.lastIndexOf("/") + 1)}`;
	const source = p.file ?? "";
	p.todos.push({ title, status: STATUS.open[0], stableKey, source });
}

/** A seed, with the title and status of `list-seeds` (src/commands.cts:349-440). */
function readSeed(p: Project, path: string, text: string): void {
	const stem = path.slice(path.lastIndexOf("/") + 1, -".md".length);
	const own = front(text)?.match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1];
	const title = own ?? /^#\s*(.+)$/m.exec(text)?.[1].trim() ?? stem;
	const status = frontmatter(text, "status")?.toLowerCase() || "dormant";
	const source = p.file ?? "";
	p.seeds.push({ title, status, stableKey: `seed:${stem}`, source });
}

const ROOT_FILES: Record<string, (p: Project, text: string) => void> = {
	"ROADMAP.md": (p, text) => readRoadmap(p, text),
	"STATE.md": readState,
	"MILESTONES.md": readMilestones,
};

function readFile(p: Project, at: string, text: string): void {
	const path = at.replace(MILESTONE_FOLDER, "");
	const archive = /^milestones\/(.+)-ROADMAP\.md$/.exec(path)?.[1];
	const phase = PHASE_PATH.exec(path);
	if (archive) readArchive(p, archive, text);
	else if (Object.hasOwn(ROOT_FILES, path)) ROOT_FILES[path](p, text);
	else if (phase) readPhaseFile(p, phase, text);
	else if (path.startsWith("todos/")) readTodo(p, path, text);
	else if (path.startsWith("seeds/")) readSeed(p, path, text);
	else readQuick(p, path, text);
}

/** `blocked` is a failure record, anything else completes the plan (src/plan-scan.cts:203-217). */
const summaryStatus = (summary: string): Status =>
	summary === "blocked" ? "blocked" : "done";

/** What the phase's SUMMARY files say of one of its PLAN files. */
function summaryOf(phase: Phase, plan: Plan): string | undefined {
	const name = summaryNames(plan.file ?? "").find((n) =>
		phase.summaries.has(n),
	);
	return name === undefined ? undefined : phase.summaries.get(name);
}

function planStatus(summary: string | undefined, running: boolean): Status {
	if (summary !== undefined) return summaryStatus(summary);
	return running ? "active" : "planned";
}

const ARCHIVED_PHASE = /^(.+)\/milestones\/[^/]+-phases\/([^/]+)$/;
const LIVE_PHASE = /^(.+)\/phases\/([^/]+)$/;
const ARCHIVED_WORKSTREAM =
	/^(.+)\/milestones\/ws-(.+)-\d{4}-\d{2}-\d{2}(?:-\d+)?$/;
/** A report, which is never among what a report covers (src/verification.cts:463-466). */
const REPORT = /(?:^|[/-])VERIFICATION\.md$/;
/** Folders as they were, and what each is now. */
type Moves = [was: string, now: string][];

/**
 * Where a phase folder may have lain before the tool moved it, which is every
 * move a report outlives (src/verification.cts:972-1010): `milestone complete`
 * and `phases clear` put phases/<dir> in milestones/<v>-phases/<dir>, with
 * ".N" after a name already taken, and `workstream complete` puts
 * workstreams/<name> in milestones/ws-<name>-<date>.
 */
function movedFrom(folder: string): Moves[] {
	const archived = ARCHIVED_PHASE.exec(folder);
	const [, scope, name] = archived ?? LIVE_PHASE.exec(folder) ?? [];
	if (!scope) return [];
	const plain = archived ? /^(.+)\.\d+$/.exec(name)?.[1] : undefined;
	const workstream = ARCHIVED_WORKSTREAM.exec(scope);
	const scopes = [scope];
	if (workstream) scopes.push(`${workstream[1]}/workstreams/${workstream[2]}`);
	const within = folder.slice(scope.length);
	return scopes.flatMap((from) =>
		[`${from}/phases/${name}`, `${from}/phases/${plain ?? name}`, from + within]
			.filter((was, i, all) => was !== folder && all.indexOf(was) === i)
			.map(
				(was): Moves => [
					[was, folder],
					[from, scope],
				],
			),
	);
}

/** A covered path, where `moves` put it. */
function movedTo(path: string, moves: Moves): string {
	const move = moves.find(([was]) => path.startsWith(`${was}/`));
	return move ? move[1] + path.slice(move[0].length) : path;
}

/**
 * A file the report covered that is not there: the tool cannot hash it and
 * calls the report stale (src/verification.cts:1096-1101). Only a file this
 * reader would have been handed can be missed.
 */
function gone(p: Project, path: string): boolean {
	const full = p.planning.slice(0, -PLANNING.length) + path;
	return gsdReader.matches(full) && !p.given.has(full);
}

/**
 * The files a report covered are where it says, or where the tool's own move
 * of the phase folder put them (src/verification.cts:1317-1336), each path
 * spelled as the tool spells it (src/verification.cts:428-430).
 */
function inPlace(p: Project, phase: Phase, covered: string[]): boolean {
	const files = covered
		.map((path) => posix.normalize(path.replaceAll("\\", "/")))
		.filter((path) => !REPORT.test(path));
	const there = (moves: Moves) =>
		!files.some((path) => gone(p, movedTo(path, moves)));
	return there([]) || movedFrom(phase.folder ?? "").some(there);
}

/**
 * What the phase's report says, while it still stands: one that lists what it
 * covered is stale once the phase holds a plan or summary it does not list
 * (src/verification.cts:1362-1371), or once a plan file it lists is not where
 * it was. Whether a covered file has changed since, which makes a report stale
 * too, the plan files do not show.
 */
function verdictOf(p: Project, phase: Phase): string | undefined {
	const { covered } = phase;
	if (!covered) return phase.verdict;
	const files = [...phase.plans.values()].map((plan) => plan.file);
	const listed = (file?: string) =>
		covered.some((path) => path === file || path.endsWith(`/${file}`));
	return [...files, ...phase.summaries.keys()].every(listed) &&
		inPlace(p, phase, covered)
		? phase.verdict
		: undefined;
}

/**
 * The tool's ladder (src/phase-status.cts:174-200): a passed report completes
 * a phase, whatever the roadmap ticks (src/verification.cts:2499-2537).
 */
function phaseStatus(p: Project, phase: Phase, current: boolean): Status {
	const verdict = verdictOf(p, phase);
	if (verdict === "passed") return "done";
	// A shipped milestone's phases are out of the tool's lists: its record stands.
	if (phase.recorded && shipped(p, phase)) return "done";
	const plans = [...phase.plans.values()];
	const finished = plans.filter(
		(plan) => planStatus(summaryOf(phase, plan), false) === "done",
	).length;
	if (finished && finished === plans.length)
		return verdict === "human_needed" ? "review" : "executed";
	return unfinished(plans.length, finished > 0 || current);
}

/** A phase with work left: begun, planned, or not even planned. */
function unfinished(plans: number, begun: boolean): Status {
	if (begun) return "active";
	return plans ? "planned" : "open";
}

const node = (
	title: string,
	status: Status,
	type: string,
	rest: Partial<PlanNode> = {},
): PlanNode => ({ title, status: STATUS[status][0], type, ...rest });

function planNode(plan: Plan, status: Status, stableKey: string): PlanNode {
	const title = plan.title || `Plan ${plan.id}`;
	const children = plan.steps.map((s) =>
		node(s.title, isDone(status) ? "done" : "open", s.gate ? "gate" : "step"),
	);
	const source = plan.source;
	return node(title, status, "plan", {
		key: num(plan.id),
		stableKey,
		source,
		children,
	});
}

const numeric = (a: string, b: string) =>
	a.localeCompare(b, "en", { numeric: true });

/** Numbered phases in number order, then custom ones as the roadmap has them. */
const byNumber = (a: Phase, b: Phase) =>
	Number(a.custom ?? false) - Number(b.custom ?? false) ||
	(a.custom ? 0 : numeric(a.key, b.key));

/** A key no other milestone or workstream of the repo repeats. */
const scoped = (p: Project, phase: Phase | undefined, key: string) =>
	[p.workstream, phase?.archived ? phase.milestone : undefined, key]
		.filter((part) => part !== undefined)
		.join("/");

function isCurrent(p: Project, phase: Phase): boolean {
	const of = milestoneFor(p, phase);
	const wanted = p.current?.milestone;
	const here = !wanted || !of || !p.milestones.has(wanted) || of === wanted;
	const named = p.current?.phase === phase.num.toLowerCase();
	return named && here && !shipped(p, phase);
}

/** The plans on disk; where the folder holds none, the ones a roadmap lists. */
function planNodes(p: Project, phase: Phase, current: boolean): PlanNode[] {
	const plans = [...phase.plans.values()].sort((a, b) => numeric(a.id, b.id));
	// `Plan: N` counts the plans of the phase, in order (src/state.cts:7761-7775).
	const running = current ? plans[(p.current?.plan ?? 0) - 1] : undefined;
	if (plans.length)
		return plans.map((plan) => {
			const listed =
				phase.listed.get(num(plan.id)) ??
				phase.listed.get(num(canonical(plan.id)));
			const status = planStatus(summaryOf(phase, plan), plan === running);
			const title = plan.title || listed?.title;
			const stableKey = `plan:${scoped(p, phase, num(plan.id))}`;
			return planNode({ ...plan, title }, status, stableKey);
		});
	// With no file, a tick is all a shipped milestone kept of a plan; in a
	// live one it says nothing, as for the phase.
	const kept = shipped(p, phase);
	return [...phase.listed].map(([id, listed]) =>
		node(
			listed.title || `Plan ${id}`,
			listed.ticked && kept ? "done" : "open",
			"plan",
			{
				key: id,
				stableKey: `plan:${scoped(p, phase, id)}`,
				source: listed.source,
			},
		),
	);
}

function phaseNode(p: Project, phase: Phase): PlanNode {
	const current = isCurrent(p, phase);
	const title = phase.name || `Phase ${phase.num}`;
	// What the report found is said, where the status alone does not say it.
	const found =
		verdictOf(p, phase) === "gaps_found" ? "Verification: gaps_found" : "";
	return node(title, phaseStatus(p, phase, current), "phase", {
		key: phase.num,
		notes: [phase.goal, found].filter(Boolean).join("\n\n") || undefined,
		source: phase.source,
		children: planNodes(p, phase, current),
	});
}

/** The status of a group nothing states one for. */
function together(children: PlanNode[]): Status {
	const done = [STATUS.done[0], STATUS.shipped[0], "closed"];
	if (children.length && children.every((c) => done.includes(c.status)))
		return "done";
	const begun = [STATUS.active[0], STATUS.executed[0], STATUS.review[0]];
	const started = children.some((c) => [...done, ...begun].includes(c.status));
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
		const id = `${phase.key}|${phase.name?.toLowerCase()}`;
		const first = seen.get(id);
		if (!first) seen.set(id, phase);
		else
			for (const [k, v] of phase.listed)
				first.listed.set(k, first.listed.get(k) ?? v);
		return !first;
	});
}

/** 999.x is the backlog, which the tool keeps out of its phase lists (src/phase-id.cts:966-1000). */
const isBacklog = (phase: Phase) =>
	/^(?:[a-z][a-z0-9_]*\.)?999(?:[.-]|$)/.test(phase.key);

function milestoneNodes(p: Project, phases: Phase[]): PlanNode[] {
	const groups = new Map<string | undefined, PlanNode[]>();
	for (const id of p.milestones.keys()) groups.set(id, []);
	for (const phase of phases) {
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
					stableKey: `milestone:${scoped(p, undefined, m.id)}`,
					source: m.source,
					children,
				}),
			);
	}
	return out;
}

/** A group of the project's own, when it holds anything. */
function group(p: Project, title: string, children: PlanNode[]): PlanNode[] {
	if (!children.length) return [];
	const stableKey = scoped(p, undefined, title.split(" ")[0].toLowerCase());
	return [
		node(title, together(children), "milestone", { stableKey, children }),
	];
}

function quickNodes(p: Project): PlanNode[] {
	return [...p.quick].map(([dir, q]) => {
		const id = dir.replace(/^((?:\d{6}-\w{3}|\d+))-.*$/, "$1");
		const slug = dir.slice(id.length + 1).replace(/-/g, " ");
		const title = p.quickNames.get(id) ?? q.title ?? (slug || dir);
		return planNode(
			{ ...q, title },
			q.summary === undefined ? "planned" : summaryStatus(q.summary),
			`quick:${dir}`,
		);
	});
}

const leafNodes = (leaves: Leaf[]): PlanNode[] =>
	leaves.map((leaf) => ({ ...leaf, type: "step" }));

function projectNodes(p: Project): PlanNode[] {
	const phases = distinct(p.phases).sort(byNumber);
	return [
		...milestoneNodes(
			p,
			phases.filter((phase) => !isBacklog(phase)),
		),
		...group(
			p,
			"Backlog",
			phases.filter(isBacklog).map((phase) => phaseNode(p, phase)),
		),
		...group(p, "Quick tasks", quickNodes(p)),
		...group(p, "Todos", leafNodes(p.todos)),
		...group(p, "Seeds", leafNodes(p.seeds)),
	];
}

/** A path under `.planning/`: that folder, its workstream, and the rest. */
function place(path: string) {
	const at = path.lastIndexOf(PLANNING);
	if (at < 0 || (at > 0 && path[at - 1] !== "/")) return undefined;
	const planning = path.slice(0, at + PLANNING.length);
	const rest = path.slice(planning.length);
	const workstream = WORKSTREAM.exec(rest);
	return workstream
		? {
				planning,
				workstream: workstream[1],
				at: rest.slice(workstream[0].length),
			}
		: { planning, at: rest };
}

function isPlanFile(path: string): boolean {
	const where = place(path);
	if (!where) return false;
	if (!where.workstream && SHARED.test(where.at)) return true;
	const at = where.at.replace(MILESTONE_FOLDER, "");
	const file = PHASE_PATH.exec(at)?.[3];
	return OWN.test(at) || (file !== undefined && kindOf(file) !== undefined);
}

/** config.json's `phase_naming`, which turns custom phase ids on. */
function isCustom(text: string): boolean {
	try {
		return JSON.parse(text)?.phase_naming === "custom";
	} catch {
		return false;
	}
}

/** What is read before what: the roadmaps name the phases the folders hold. */
function rank(at: string): number {
	if (at === "ROADMAP.md") return 0;
	return PHASE_PATH.test(at.replace(MILESTONE_FOLDER, "")) ? 2 : 1;
}

function projects(files: PlanFile[]): Project[] {
	const found = new Map<string, Project>();
	const given = new Set(files.map((file) => file.path));
	const placed = files.flatMap((file) => {
		const where = place(file.path);
		return where ? [{ file, ...where }] : [];
	});
	const custom = new Set(
		placed
			.filter((f) => f.at === "config.json" && isCustom(f.file.text))
			.map((f) => f.planning),
	);
	const order = (a: (typeof placed)[0], b: (typeof placed)[0]) =>
		rank(a.at) - rank(b.at) || numeric(a.file.path, b.file.path);
	for (const { file, planning, workstream, at } of placed.sort(order)) {
		if (at === "config.json") continue;
		const id = `${planning}\n${workstream ?? ""}`;
		let p = found.get(id);
		if (!p) {
			p = {
				planning,
				given,
				workstream,
				custom: custom.has(planning),
				phases: [],
				dirs: new Map(),
				milestones: new Map(),
				quick: new Map(),
				quickNames: new Map(),
				todos: [],
				seeds: [],
			};
			found.set(id, p);
		}
		p.file = file.path;
		readFile(p, at, file.text);
	}
	return [...found.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([, p]) => p);
}

/** One `.planning/` folder: its own plan, then each workstream's under its name. */
function planningNodes(all: Project[]): PlanNode[] {
	const nodes = all.flatMap((p) => {
		const folder = p.workstream ? `workstreams/${p.workstream}/` : "";
		const source = `${p.planning}${folder}ROADMAP.md`;
		// The roadmap stands for what no one file named (a group, an empty one).
		const own = projectNodes(p).map((n) => ({
			...n,
			source: n.source ?? source,
		}));
		if (!p.workstream) return own;
		const stableKey = `workstream:${p.workstream}`;
		const children = own;
		return [
			node(p.workstream, together(own), "milestone", {
				stableKey,
				source,
				children,
			}),
		];
	});
	if (nodes.length) return nodes;
	// A project with nothing listed yet still shows up, under its own name.
	const [{ title, planning }] = all;
	const source = `${planning}ROADMAP.md`;
	return [
		node(clean(title ?? "") || "Roadmap", "open", "milestone", { source }),
	];
}

function read(files: PlanFile[]): PlanResult {
	const byFolder = new Map<string, Project[]>();
	for (const p of projects(files))
		byFolder.set(p.planning, [...(byFolder.get(p.planning) ?? []), p]);
	const nodes = [...byFolder].flatMap(([planning, all]) => {
		const own = planningNodes(all);
		if (byFolder.size === 1) return own;
		const root = planning.slice(0, -PLANNING.length);
		const title = root.replace(/\/$/, "") || "(repository root)";
		return [
			node(title, together(own), "milestone", {
				stableKey: `root:${root}`,
				children: own,
			}),
		];
	});
	const statuses: PlanStatus[] = Object.values(STATUS).map(
		([id, label, category]) => ({ id, label, category }),
	);
	// A seed keeps the tool's word for its state: dormant, triggered, closed.
	const words = new Set(
		[...byFolder.values()].flat().flatMap((p) => p.seeds.map((s) => s.status)),
	);
	for (const id of words)
		if (!statuses.some((s) => s.id === id))
			statuses.push({
				id,
				label: id[0].toUpperCase() + id.slice(1),
				category: id === "closed" ? "done" : "open",
			});
	return { nodes, statuses, problems: [] };
}

export const gsdReader: PlanReader = {
	format: "gsd",
	label: "GSD",
	matches: (path) => isPlanFile(path) && !VENDORED.test(path),
	read,
};
