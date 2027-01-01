/**
 * GitHub Spec Kit: one `tasks.md` per feature folder, `## Phase` headings and
 * checkbox tasks. Feature folders are under `specs/`, or wherever
 * `.specify/feature.json` says the current one is. Checked against
 * specify-cli 1.5.1 (tag v1.5.1); `file:line` below is its source at that tag.
 */
import { isAbsolute, posix, relative, resolve } from "node:path";
import { stripSpans } from "../text";
import type { PlanFile, PlanNode, PlanReader, PlanStatus } from "../types";

const PENDING = "pending";
const ACTIVE = "in-progress";
const DONE = "completed";
const CANCELLED = "cancelled";

const STATUSES: PlanStatus[] = [
	{ id: CANCELLED, label: "Cancelled", category: "done" },
	{ id: PENDING, label: "Pending", category: "open" },
	{ id: ACTIVE, label: "In Progress", category: "active" },
	{ id: DONE, label: "Completed", category: "done" },
];

const TASKS = /(^|\/)tasks\.md$/i;
/** A feature's plan is a design document, not a task list (scripts/bash/common.sh:234-240). */
const PLAN = /(^|\/)plan\.md$/;
const IN_SPECS = /(^|\/)specs\//i;
const POINTER = /(^|\/)\.specify\/feature\.json$/;
/** Templates, vendored tool sources, test data, and Kiro's own specs folder. */
const FOREIGN =
	/(^|\/)(node_modules|vendor|templates|fixtures|__fixtures__|testdata|\.specify\/templates|\.bmad-core|\.kiro)\//i;

const HEADING = /^(#{1,6})\s+(.*?)\s*#*$/;
const CHECKBOX = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX~/-])\]\*?(?!\()\s*(.*)$/;
const BARE_ITEM = /^(\s*)[-*+]\s+((?:\*\*)?T\d{2,}[a-z]?\b.*)$/;
const ITEM_ID =
	/^(?:\*\*|~~)?\[?([A-Z]{1,3}-?\d{1,4}[a-z]?|\d+(?:\.\d+)+)\]?(?![\w.])(?:\*\*|~~)?\s*[:.)\-—–]?(?:\*\*)?\s*/;
/** spec-kit's own task numbers, the only ids taken out of a title. */
const OWN_ID = /^T\d{2,}[a-z]?$/;
const HEADING_ID =
	/^(?:Task\s+(\d+(?:\.\d+)*)|(T\d{2,}[a-z]?))(?![\w.])\s*[:.\-—–]?\s*/i;
const PHASE_ID =
	/^(?:Phase|阶段)\s*(\d+(?:\.\d+)?[a-z]?|[IVX]+\b|N\b)\s*[:：.\-—–]?\s*/i;
const TAGS = /^(?:\[(?:P|US-?\d+|[A-Z][A-Za-z0-9 ,/_-]{0,14})\]\s*)+/;
const STATUS_LINE = /^\**\s*(?:Status|状态)\s*\**\s*[:：]\**\s*(.+)$/i;
const DONE_MARK = /✅|✔/;

function statusFromWords(words: string): string | undefined {
	if (/not |pending|todo|planned|draft|ready|⏳/i.test(words)) return PENDING;
	if (/progress|active|ongoing|🚧|🔄/i.test(words)) return ACTIVE;
	if (/complete|done|implemented|✅|✔/i.test(words)) return DONE;
	return undefined;
}

/** Markdown to plain words. "__" stays: task text names files (src/pkg/__init__.py). */
function plain(text: string): string {
	return text
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\*\*|~~|`/g, "")
		.replace(/✅|✔️?|☑️?|🎯|⚠️?|🚧|🔄|⏳/gu, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** A long task line: its first sentence names it, the whole line is the note. */
function shorten(text: string): { title: string; notes?: string } {
	if (text.length <= 140) return { title: text };
	const cut = /^.{30,200}?(?:[.;](?=\s)|[。；])/.exec(text)?.[0];
	return {
		title: (cut ?? text.slice(0, 200)).replace(/[.;。；]$/, ""),
		notes: text,
	};
}

function taskNode(body: string, status: string): PlanNode {
	const id = ITEM_ID.exec(body);
	const rest = id && OWN_ID.test(id[1]) ? body.slice(id[0].length) : body;
	const text = plain(rest)
		.replace(TAGS, "")
		.replace(/\s*\[P\]$/, "");
	return {
		...shorten(text || id?.[1] || plain(body)),
		status,
		type: "step",
		key: id?.[1],
	};
}

function phaseTitle(text: string): { title: string; key?: string } {
	const phase = PHASE_ID.exec(text);
	const title = plain(phase ? text.slice(phase[0].length) : text)
		.replace(/\((?:Priority|优先级)[^)]*\)/gi, "")
		.replace(
			/\s*(?:[-—–]\s*|\()(?:COMPLETED?|DONE|IN PROGRESS|MVP)\b[^)]*\)?$/i,
			"",
		)
		.replace(/\s+MVP$/, "")
		.trim();
	return { title: title || plain(text), key: phase?.[1] };
}

interface Section {
	node: PlanNode;
	level: number;
	/** What the file says about the section itself. */
	said?: string;
	task: boolean;
}

function section(level: number, text: string): Section {
	const id = HEADING_ID.exec(text);
	const said = DONE_MARK.test(text) ? DONE : undefined;
	const named = id
		? {
				title: plain(text.slice(id[0].length))
					.replace(TAGS, "")
					.replace(/\s*\[P\]$/, ""),
				key: id[1] ?? id[2],
			}
		: phaseTitle(text);
	const node: PlanNode = {
		...named,
		title: named.title || plain(text),
		status: PENDING,
		type: id ? "step" : "phase",
		children: [],
	};
	return { node, level, said, task: id !== null };
}

/** Lines outside code fences and HTML comments. */
function prose(text: string): string[] {
	const out: string[] = [];
	let fence = "";
	for (const line of stripSpans(text, "<!--", "-->").split(/\r?\n/)) {
		// A fence closes on its own character, at least as many of them.
		const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
		if (mark && !fence) fence = mark;
		else if (mark?.startsWith(fence)) fence = "";
		else if (!fence) out.push(line);
	}
	return out;
}

interface Parsed {
	title?: string;
	said?: string;
	nodes: PlanNode[];
}

/** A ticked box is done, "~" or "/" under way; without a box only a check mark says so. */
function itemStatus(mark: string, body: string): string {
	if (/x/i.test(mark)) return DONE;
	if (!mark) return DONE_MARK.test(body) ? DONE : PENDING;
	if (mark === "-" && body.includes("~~")) return CANCELLED;
	return mark === " " ? PENDING : ACTIVE;
}

class Outline {
	readonly result: Parsed = { nodes: [] };
	private sections: Section[] = [];
	private items: { indent: number; node: PlanNode }[] = [];
	private done: Section[] = [];

	constructor(private readonly item: RegExp) {}

	line(line: string): void {
		const heading = HEADING.exec(line);
		const found = heading ? null : this.item.exec(line);
		if (heading) this.heading(heading[1].length, heading[2]);
		else if (found) this.task(found);
		else {
			const said = STATUS_LINE.exec(line)?.[1];
			if (said) this.status(said);
		}
	}

	private status(words: string): void {
		const said = statusFromWords(words);
		const open = this.sections.at(-1);
		if (open) open.said = said ?? open.said;
		else this.result.said ??= said;
	}

	private heading(level: number, text: string): void {
		this.items = [];
		if (
			level === 1 &&
			this.result.title === undefined &&
			!PHASE_ID.test(text)
		) {
			this.result.title = text;
			return;
		}
		while ((this.sections.at(-1)?.level ?? 0) >= level) this.sections.pop();
		const next = section(level, text);
		this.siblings().push(next.node);
		this.sections.push(next);
		this.done.push(next);
	}

	private siblings(): PlanNode[] {
		const parent = this.sections.at(-1)?.node;
		if (!parent) return this.result.nodes;
		parent.children ??= [];
		return parent.children;
	}

	private task(found: RegExpExecArray): void {
		const space = found[1];
		// BARE_ITEM has no mark group.
		const mark = found.length === 4 ? found[2] : "";
		const body = found[found.length - 1];
		const status = itemStatus(mark, body);
		const node = taskNode(body, status);
		const indent = space.length;
		while ((this.items.at(-1)?.indent ?? -1) >= indent) this.items.pop();
		const parent = this.items.at(-1)?.node;
		if (parent) {
			parent.children ??= [];
			parent.children.push(node);
		} else this.siblings().push(node);
		this.items.push({ indent, node });
	}

	finish(): Parsed {
		const tasks = new Set(this.done.filter((s) => s.task).map((s) => s.node));
		const said = new Map(this.done.map((s) => [s.node, s.said]));
		this.result.nodes = settle(this.result.nodes, tasks, said);
		return this.result;
	}
}

const isOver = (status: string) => status === DONE || status === CANCELLED;

/** A group's status from its children. */
function rollUp(nodes: PlanNode[]): string {
	if (nodes.every((n) => isOver(n.status))) return DONE;
	return nodes.some((n) => n.status !== PENDING) ? ACTIVE : PENDING;
}

/** Drop headings without tasks and give the others their status. */
function settle(
	nodes: PlanNode[],
	tasks: Set<PlanNode>,
	said: Map<PlanNode, string | undefined>,
): PlanNode[] {
	return nodes.filter((node) => {
		// A checkbox item keeps its own status; only headings are in `said`.
		if (node.children) node.children = settle(node.children, tasks, said);
		if (!said.has(node)) return true;
		if (node.children?.length) node.status = rollUp(node.children);
		else if (tasks.has(node)) node.status = said.get(node) ?? PENDING;
		else return false;
		return true;
	});
}

/** Text a hard wrap moved to the next, indented line belongs to its task. */
const WRAPPED = /^\s{2,}(?![-*+]\s|\d+[.)]\s|#|\||>|\*\*)\S/;

function joinWrapped(lines: string[]): string[] {
	const out: string[] = [];
	let inTask = false;
	for (const line of lines) {
		if (inTask && WRAPPED.test(line)) out[out.length - 1] += ` ${line.trim()}`;
		else {
			out.push(line);
			inTask = CHECKBOX.test(line);
		}
	}
	return out;
}

function parse(text: string): Parsed {
	const lines = joinWrapped(prose(text));
	const boxed = lines.some((l) => CHECKBOX.test(l));
	const outline = new Outline(boxed ? CHECKBOX : BARE_ITEM);
	for (const line of lines) outline.line(line);
	return outline.finish();
}

interface Feature {
	/** The folder that holds its `.specify/`: "" for the repo's own project. */
	project: string;
	dir: string;
	node: PlanNode;
}

const GENERIC =
	/^(?:implementation\s+)?(?:tasks?|task (?:list|breakdown)|任务(?:清单|列表)?)\s*(?:[:：\-—–]\s*|$)/i;
/** The tool's FEATURE_NUM: digits, or a timestamp (create-new-feature.sh:358, 383). */
const NUMBER = /^(\d{8}-\d{6}|\d+)[-_]/;

function featureTitle(heading: string | undefined, folder: string): string {
	const title = plain(heading ?? "")
		.replace(GENERIC, "")
		.replace(
			/\s*[-—–:]?\s*(?:implementation )?(?:tasks?|task (?:list|breakdown))$/i,
			"",
		)
		.trim();
	if (title && !/\[.*\]/.test(title)) return title;
	return folder.replace(NUMBER, "").replace(/[-_/]+/g, " ") || "Tasks";
}

const dirOf = (path: string) =>
	path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** `owner`: the project whose pointer names the folder, for one outside `specs/`. */
function feature(file: PlanFile, owner = ""): Feature {
	const dir = dirOf(file.path);
	const at = /(^|\/)specs(\/|$)/i.exec(dir);
	const project = at ? dir.slice(0, at.index) : owner;
	const folder = at ? dir.slice(at.index + at[0].length) : posix.basename(dir);
	const parsed = parse(file.text);
	const node: PlanNode = {
		title: featureTitle(parsed.title, folder),
		status: parsed.nodes.length
			? rollUp(parsed.nodes)
			: (parsed.said ?? PENDING),
		type: "milestone",
		source: file.path,
		stableKey: `feature:${dir}`,
		key: NUMBER.exec(posix.basename(folder))?.[1],
		children: parsed.nodes,
	};
	return { project, dir, node };
}

/**
 * What a pointer file says, read as the tool reads it: as JSON, and failing
 * that its first such line (scripts/bash/common.sh:95-132).
 */
function pointerValue(text: string): string | undefined {
	try {
		const value = JSON.parse(text)?.feature_directory;
		if (typeof value === "string" && value) return value;
	} catch {
		// Half written: the line may still be whole.
	}
	return /"feature_directory"\s*:\s*"([^"]*)"/.exec(text)?.[1] || undefined;
}

/**
 * The folder a pointer names, as a path from the folder being read; undefined
 * when it is not in it. The tool takes the value from the folder that holds
 * `.specify/`, or as it stands when absolute (common.sh:204-210).
 */
function pointed(
	project: string,
	value: string,
	root?: string,
): string | undefined {
	// An absolute value cannot be placed without knowing where this folder is.
	if (root === undefined && isAbsolute(value)) return undefined;
	const from = root ?? "/unknown";
	// "\": what the tool's PowerShell scripts write on Windows.
	const to = relative(from, resolve(from, project, value.replace(/\\+/g, "/")));
	const dir = to.replace(/\\/g, "/");
	const outside = dir === ".." || dir.startsWith("../") || isAbsolute(to);
	return outside ? undefined : dir;
}

/** Each project's pointer: the folder it names, if that is in what is read. */
function pointers(
	files: PlanFile[],
	root?: string,
): Map<string, string | undefined> {
	const out = new Map<string, string | undefined>();
	for (const file of files) {
		// A pointer in test data or a vendored copy is not this repo's.
		if (!POINTER.test(file.path) || FOREIGN.test(file.path)) continue;
		// A broken or half-written pointer is no evidence, not a problem.
		const value = pointerValue(file.text);
		if (value === undefined) continue;
		const project = file.path.replace(POINTER, "");
		out.set(project, pointed(project, value, root));
	}
	return out;
}

/** A task list known by its path: one under `specs/`. */
const inSpecs = (path: string) =>
	TASKS.test(path) && IN_SPECS.test(path) && !FOREIGN.test(path);

/** A feature's task list: under `specs/`, or in the folder a pointer names. */
const isTasks = (path: string, named: Set<string | undefined>) =>
	inSpecs(path) || (TASKS.test(path) && named.has(dirOf(path)));

/**
 * What the pointers add to the files known by their path: the task list of a
 * named folder outside `specs/`, and each `plan.md` that is surely a feature's,
 * beside a task list or under the `specs/` of a project with a pointer.
 */
function claims(files: PlanFile[], root?: string): string[] {
	const current = pointers(files, root);
	const named = new Set(current.values());
	const paths = files.map((f) => f.path);
	const features = new Set([
		...named,
		...paths.filter((p) => isTasks(p, named)).map(dirOf),
	]);
	const specs = [...current.keys()].map((p) => (p ? `${p}/specs/` : "specs/"));
	return paths.filter((path) =>
		PLAN.test(path)
			? features.has(dirOf(path)) || specs.some((s) => path.startsWith(s))
			: isTasks(path, named),
	);
}

/** The first unticked task, marking the headings above it as under way. */
function startNext(nodes: PlanNode[]): boolean {
	for (const node of nodes) {
		if (isOver(node.status)) continue;
		if (node.type === "step" && !node.children?.length) node.status = ACTIVE;
		else if (startNext(node.children ?? [])) node.status = ACTIVE;
		else continue;
		return true;
	}
	return false;
}

function start(current: Feature): void {
	if (current.node.status === DONE) return;
	if (current.node.status === ACTIVE) startNext(current.node.children ?? []);
	current.node.status = ACTIVE;
}

function byProject(features: Feature[]): Map<string, Feature[]> {
	const out = new Map<string, Feature[]>();
	for (const f of features)
		out.set(f.project, [...(out.get(f.project) ?? []), f]);
	return out;
}

const within = (dir: string, project: string) =>
	project === "" || dir === project || dir.startsWith(`${project}/`);

/**
 * The next task counts as under way only where the current feature is certain:
 * the one a pointer names, and no other under that pointer's project. Where
 * there is no pointer (the tool keeps it out of git, so a fresh clone has
 * none), the only partly ticked feature of a project.
 */
function markCurrent(
	features: Feature[],
	current: Map<string, string | undefined>,
): void {
	const named = new Set(current.values());
	const projects = [...current.keys()];
	const unpointed = features.filter(
		(f) => !projects.some((p) => within(f.dir, p)),
	);
	for (const f of features) if (named.has(f.dir)) start(f);
	for (const own of byProject(unpointed).values()) {
		const partly = own.filter((f) => f.node.status === ACTIVE);
		if (partly.length === 1) start(partly[0]);
	}
}

export const specKitReader: PlanReader = {
	format: "spec-kit",
	label: "Spec Kit",
	matches: (path) => POINTER.test(path) || inSpecs(path),
	claims,
	read: (files, root) => {
		const current = pointers(files, root);
		const named = new Set(current.values());
		const owner = (dir: string) =>
			[...current].find(([, to]) => to === dir)?.[0];
		const features = files
			.filter((f) => isTasks(f.path, named))
			.map((f) => feature(f, owner(dirOf(f.path))));
		markCurrent(features, current);
		const nodes: PlanNode[] = [];
		for (const [project, own] of byProject(features)) {
			const children = own.map((f) => f.node);
			if (!project) nodes.push(...children);
			else
				nodes.push({
					title: project,
					status: rollUp(children),
					type: "milestone",
					stableKey: `project:${project}`,
					children,
				});
		}
		return { nodes, statuses: STATUSES, problems: [] };
	},
};
