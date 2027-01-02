/**
 * Backlog.md (MrLesk/Backlog.md): one markdown file per task, draft or
 * milestone, with YAML front matter, under `backlog/` (or `.backlog/`, or a
 * configured folder). Statuses are the ones the files and config name.
 *
 * Checked against release 2.1.1 (tag v2.1.1, cd360817); `src/…:line` below
 * is the tool's source at that tag.
 */
import { stripSpans } from "../text";
import type {
	Category,
	PlanFile,
	PlanNode,
	PlanProblem,
	PlanReader,
	PlanStatus,
} from "../types";

type Yaml = Record<string, string | string[]>;
type Folder =
	| "tasks"
	| "completed"
	| "drafts"
	| "milestones"
	| "archive/tasks"
	| "archive/milestones";

interface Config {
	/** The project folder: where `backlog.config.yml` is, or the backlog folder's parent. */
	root: string;
	name: string;
	directory: string;
	statuses: string[];
	prefix: string;
	priorities: string[];
	/** The projects of a workspace, as paths from `root`. */
	projects?: string[];
}

interface Project {
	root: string;
	/** The backlog folder. */
	folder: string;
	/** Missing for a `backlog/` folder no config names: the tool has no project there. */
	config?: Config;
}

interface Item {
	root: string;
	folder: Folder;
	id: string;
	title: string;
	meta: Yaml;
	body: string;
	path: string;
}

const SKIPPED =
	/(^|\/)(node_modules|vendor|templates?|fixtures|__fixtures__|testdata|examples?)\//i;
const ROOT_CONFIG = "backlog.config.yml";
const CONFIG = /(^|\/)(\.?backlog\/config\.ya?ml|backlog\.config\.yml)$/;
const ENTRY =
	/^(?:(.*?)\/)?(tasks|completed|drafts|milestones|archive\/tasks|archive\/milestones)\/([^/]+)\.md$/;
/** "task-12 - Title": distinctive enough to claim in a renamed backlog folder. */
const NUMBERED = /^[a-z]+-\d+(\.\d+)* - /i;
const FOLDERS = ["backlog", ".backlog"];

/**
 * Claims more than is shown, so that no other reader takes a file of the
 * tool's folders for a plan of its own: `read` keeps what the tool lists.
 */
function matches(path: string): boolean {
	if (SKIPPED.test(path)) return false;
	if (CONFIG.test(path)) return true;
	const m = ENTRY.exec(path);
	if (!m || /^readme$/i.test(m[3])) return false;
	const root = m[1] ?? "";
	// Of the archive, only tasks and milestones are claimed.
	if (/(^|\/)archive$/.test(root)) return false;
	return /(^|\/)\.?backlog$/.test(root) || NUMBERED.test(m[3]);
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t" };

function scalar(raw: string): string {
	const v = raw.trim();
	if (v.length > 1 && v.startsWith('"') && v.endsWith('"'))
		return v.slice(1, -1).replace(/\\(.)/g, (_, c) => ESCAPES[c] ?? c);
	if (v.length > 1 && v.startsWith("'") && v.endsWith("'"))
		return v.slice(1, -1).replaceAll("''", "'");
	return v === "null" || v === "~" ? "" : v.replace(/\s+#.*$/, "");
}

function inlineList(v: string): string[] {
	const parts =
		v.slice(1, -1).match(/"(?:\\.|[^"])*"|'(?:''|[^'])*'|[^,]+/g) ?? [];
	return parts.map(scalar).filter(Boolean);
}

/** One top-level value: its first line and the indented lines under it. */
function value(first: string, rest: string[]): string | string[] {
	const lines = rest.map((l) => l.trim()).filter(Boolean);
	if (/^[>|][+-]?$/.test(first))
		return lines.join(first.startsWith("|") ? "\n" : " ");
	if (!first && lines[0]?.startsWith("- "))
		return lines
			.filter((l) => l.startsWith("- "))
			.map((l) => scalar(l.slice(2)));
	const joined = [first, ...lines].join(" ").trim();
	if (joined.startsWith("[") && joined.endsWith("]")) return inlineList(joined);
	return scalar(joined);
}

/** The top-level keys of the YAML that Backlog.md writes. Nested maps are not needed. */
function yaml(text: string): Yaml {
	const entries: { key: string; first: string; rest: string[] }[] = [];
	for (const line of text.split(/\r?\n/)) {
		const m = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(line);
		if (m) entries.push({ key: m[1], first: (m[2] ?? "").trim(), rest: [] });
		else if (!line.startsWith("#")) entries.at(-1)?.rest.push(line);
	}
	return Object.fromEntries(
		entries.map((e) => [e.key, value(e.first, e.rest)]),
	);
}

const str = (v: string | string[] | undefined) =>
	(Array.isArray(v) ? v.join(", ") : (v ?? "")).trim();
const list = (v: string | string[] | undefined) =>
	Array.isArray(v) ? v : v ? [v] : [];

function split(text: string): { meta: Yaml; body: string; broken: boolean } {
	const m = /^\s*---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
	if (m)
		return { meta: yaml(m[1]), body: text.slice(m[0].length), broken: false };
	return { meta: {}, body: text, broken: /^\s*---\r?\n/.test(text) };
}

const DEFAULT_STATUSES = ["To Do", "In Progress", "Done"];
const DEFAULT_PRIORITIES = ["high", "medium", "low"];
const priority = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

const join = (dir: string, rest: string) => (dir ? `${dir}/${rest}` : rest);
const parent = (path: string) => path.split("/").slice(0, -1).join("/");

/** `rel` walked from `base`; undefined when it is absolute or leaves the repository. */
function walk(base: string, rel: string): string | undefined {
	if (/^([a-z]:)?[\\/]/i.test(rel)) return undefined;
	const out = base ? base.split("/") : [];
	for (const part of rel.split(/[\\/]/)) {
		if (part === ".." && out.pop() === undefined) return undefined;
		if (part && part !== "." && part !== "..") out.push(part);
	}
	return out.join("/");
}

function config(file: PlanFile): Config {
	const y = yaml(file.text);
	const dir = parent(file.path);
	const statuses = list(y.statuses).filter(Boolean);
	const priorities = list(y.priorities).map(priority).filter(Boolean);
	return {
		root: file.path.endsWith(ROOT_CONFIG) ? dir : parent(dir),
		name: str(y.project_name),
		// It may not leave the project (src/utils/backlog-directory.ts:209-226).
		directory: walk("", str(y.backlog_directory)) ?? "",
		// src/constants/index.ts:55, src/file-system/operations.ts:3284
		statuses: statuses.length > 0 ? statuses : DEFAULT_STATUSES,
		prefix: (str(y.task_prefix) || "task").toLowerCase(),
		priorities: priorities.length > 0 ? priorities : DEFAULT_PRIORITIES,
		projects: y.projects === undefined ? undefined : list(y.projects),
	};
}

/**
 * The project of one folder, as the tool finds it: a root config that names
 * the project or a workspace, else `backlog/`, else `.backlog/`
 * (src/utils/backlog-directory.ts:96-141, 234-262). A `backlog/` folder no
 * config names is still read, though the tool has no project there: only the
 * names in it say what its statuses mean.
 */
function projectAt(
	root: string,
	configs: Map<string, Config>,
	used: Set<string>,
): Project | undefined {
	const inFolder = (name: string) =>
		configs.get(join(root, `${name}/config.yml`)) ??
		configs.get(join(root, `${name}/config.yaml`));
	const name =
		FOLDERS.find(inFolder) ?? FOLDERS.find((n) => used.has(join(root, n)));
	const own = configs.get(join(root, ROOT_CONFIG));
	if (own && (own.name || own.projects)) {
		const folder = join(root, own.directory || name || FOLDERS[0]);
		return { root, folder, config: own };
	}
	return name
		? { root, folder: join(root, name), config: inFolder(name) }
		: undefined;
}

function projectsOf(
	configs: Map<string, Config>,
	used: Set<string>,
): Project[] {
	const roots = [...configs.values()].map((c) => c.root);
	return [...new Set([...roots, ...[...used].map(parent)])]
		.flatMap((root) => projectAt(root, configs, used) ?? [])
		.sort((a, b) => a.root.localeCompare(b.root));
}

/** The projects a workspace's config lists, in its order (src/file-system/workspace.ts:124-243). */
function mounted<T>(p: Project, byRoot: Map<string, T>): T[] {
	return (p.config?.projects ?? []).flatMap((rel) => {
		const root = walk(p.root, rel);
		if (root === undefined || root === p.root) return [];
		const found = byRoot.get(root);
		return found ? [found] : [];
	});
}

/** A workspace, then its projects: the order of `backlog workspace list`. */
function inWorkspaceOrder(all: Project[]): Project[] {
	const byRoot = new Map(all.map((p) => [p.root, p]));
	const out = new Set<Project>();
	for (const first of all) {
		// Depth first without recursion: workspaces can be nested without end.
		const next = [first];
		for (let p = next.pop(); p; p = next.pop()) {
			if (out.has(p)) continue;
			out.add(p);
			for (const child of mounted(p, byRoot).reverse()) next.push(child);
		}
	}
	return [...out];
}

/** "task-12 - Some-title" read as an id and a title. */
function fromName(name: string): { id: string; title: string } {
	const m = /^([a-z]+-\d+(?:\.\d+)*) - (.*)$/i.exec(name);
	if (!m) return { id: "", title: name.replace(/[-_]+/g, " ") };
	return { id: m[1], title: m[2].replace(/-+/g, " ") };
}

function item(file: PlanFile, problems: PlanProblem[]): Item | null {
	const m = ENTRY.exec(file.path);
	if (!m || !file.text.trim()) return null;
	const { meta, body, broken } = split(file.text);
	if (broken) {
		problems.push({ path: file.path, message: "front matter is not closed" });
		return null;
	}
	const name = fromName(m[3]);
	const heading = /^#\s+(.+)$/m.exec(body)?.[1];
	return {
		root: m[1] ?? "",
		folder: m[2] as Folder,
		id: str(meta.id) || name.id,
		title: str(meta.title).replace(/\s+/g, " ") || heading || name.title,
		meta,
		body,
		path: file.path,
	};
}

const CATEGORIES: [Category, RegExp][] = [
	["waiting", /block|wait|hold|paus|review|approv|defer/i],
	[
		"done",
		/\b(done|complete|completed|closed|finished|shipped|released|merged|resolved|cancell?ed|dropped|superseded|won'?t)\b|完了/i,
	],
	[
		"active",
		/progress|doing|active|wip|develop|implement|working|testing|verif|进行/i,
	],
	[
		"open",
		/to.?do|open|new|backlog|draft|ready|planned|not.started|triage|idea|later|next/i,
	],
];

const DRAFT = "Draft";
/** What the tool calls the column of tasks without a status (src/cli.ts:2249). */
const NO_STATUS = "No Status";

/**
 * With a config, the tool's only rule: the first status is not started and
 * the last is finished (src/utils/terminal-status.ts:3-7, 35-45). A name says
 * nothing there; names are read only where no config lists the statuses.
 */
function category(
	name: string,
	order: string[] | undefined,
	at: number,
): Category {
	if (name === NO_STATUS) return "open";
	if (!order)
		return (
			CATEGORIES.find(([, pattern]) => pattern.test(name))?.[0] ?? "active"
		);
	if (at >= 0 && at === order.length - 1) return "done";
	return at === 0 || name === DRAFT ? "open" : "active";
}

const MEANS: Record<Category, string> = {
	open: "not started",
	active: "in progress",
	waiting: "waiting",
	done: "finished",
};

/**
 * The statuses of all the backlogs read together. What a status means is each
 * project's own matter, so one word that means two things is two statuses,
 * shown under the same name. The first meaning read keeps the word as its id.
 */
class StatusList {
	private readonly byId = new Map<string, PlanStatus>();
	private readonly ids = new Map<string, string>();

	id(label: string, category: Category): string {
		const key = `${category}\n${label}`;
		const known = this.ids.get(key);
		if (known !== undefined) return known;
		let id = label;
		for (let n = 1; this.byId.has(id); n++)
			id = `${label} (${MEANS[category]})${n > 1 ? ` ${n}` : ""}`;
		this.byId.set(id, { id, label, category });
		this.ids.set(key, id);
		return id;
	}

	category(id: string): Category | undefined {
		return this.byId.get(id)?.category;
	}

	get all(): PlanStatus[] {
		return [...this.byId.values()];
	}
}

/** The statuses one backlog folder uses, spelled as its config spells them. */
class Statuses {
	/** The config's spelling of a status, by its lower-case form. */
	private readonly spelled = new Map<string, string>();
	/** Where the config lists a status first. */
	private readonly place = new Map<string, number>();
	private readonly ids = new Map<string, string>();
	/** The config's statuses, in its order. */
	readonly listed: string[];

	constructor(
		private readonly all: StatusList,
		private readonly order: string[] | undefined,
	) {
		(order ?? []).forEach((name, at) => {
			const lower = name.trim().toLowerCase();
			if (!this.spelled.has(lower)) this.spelled.set(lower, name);
			if (!this.place.has(name)) this.place.set(name, at);
		});
		this.listed = (order ?? []).map((name) => this.add(name));
	}

	add(name: string): string {
		const label = this.spelled.get(name.trim().toLowerCase()) ?? name;
		const known = this.ids.get(label);
		if (known !== undefined) return known;
		const at = this.place.get(label) ?? -1;
		const id = this.all.id(label, category(label, this.order, at));
		this.ids.set(label, id);
		return id;
	}

	get open() {
		return this.add(this.order?.[0] ?? "To Do");
	}

	get done() {
		return this.add(this.order?.at(-1) ?? "Done");
	}

	of(it: Item): string {
		const named = str(it.meta.status);
		if (named) return this.add(named);
		return this.add(it.folder === "drafts" ? DRAFT : NO_STATUS);
	}

	/** A group's status: all done, any started, else open. */
	rollUp(nodes: PlanNode[]): string {
		const of = nodes.map((n) => this.all.category(n.status));
		if (of.length > 0 && of.every((c) => c === "done")) return this.done;
		if (of.some((c) => c === "done" || c === "active"))
			return this.add(
				this.order && this.order.length > 2 ? this.order[1] : "In Progress",
			);
		return this.open;
	}
}

/** The text under `## <heading>`, up to the next second-level heading. */
function section(body: string, heading: string): string {
	const start = new RegExp(`^## +${heading}[^\\n]*$`, "im").exec(body);
	if (!start) return "";
	const rest = body.slice(start.index + start[0].length);
	const end = rest.search(/^## /m);
	return stripSpans(end < 0 ? rest : rest.slice(0, end), "<!--", "-->").trim();
}

const MARKER =
	/^<!-- (SECTION:[A-Z][A-Z0-9_]*|COMMENTS|COMMENT|AC|DOD):(BEGIN|END) -->[\t ]*$/;

/** The lines inside a marked block other than the criteria's: the tool reads no criteria there. */
function maskedLines(marks: (RegExpExecArray | null)[]): boolean[] {
	const edges = new Array<number>(marks.length + 1).fill(0);
	const begun = new Map<string, number[]>();
	marks.forEach((m, i) => {
		if (!m || m[1] === "AC") return;
		const open = begun.get(m[1]) ?? [];
		begun.set(m[1], open);
		const from = m[2] === "END" ? open.pop() : undefined;
		if (m[2] === "BEGIN") open.push(i);
		if (from === undefined) return;
		edges[from]++;
		edges[i + 1]--;
	});
	let depth = 0;
	return marks.map((_, i) => {
		depth += edges[i];
		return depth > 0;
	});
}

/**
 * The lines that may hold criteria, as the tool picks them: the marked blocks
 * that follow a "## Acceptance Criteria" heading, else the text under such
 * headings. A marker counts only alone on its line, and markers that do not
 * pair up leave nothing (src/markdown/structured-sections.ts:350-449, 740-826).
 */
function criteriaLines(lines: string[]): { marked: boolean; at: number[] } {
	const marks = lines.map((line) => MARKER.exec(line));
	const masked = maskedLines(marks);
	const own = marks.flatMap((m, i) =>
		m?.[1] === "AC" && !masked[i] ? [{ begin: m[2] === "BEGIN", i }] : [],
	);
	if (own.length % 2 || own.some((t, n) => t.begin !== (n % 2 === 0)))
		return { marked: true, at: [] };
	const headed = (i: number): boolean => {
		let above = i - 1;
		while (above >= 0 && /^[\t ]*$/.test(lines[above])) above--;
		return /^## Acceptance Criteria[\t ]*$/i.test(lines[above] ?? "");
	};
	const at: number[] = [];
	for (let n = 0; n < own.length; n += 2)
		if (headed(own[n].i))
			for (let i = own[n].i + 1; i < own[n + 1].i; i++) at.push(i);
	if (at.length > 0) return { marked: true, at: at.filter((i) => !masked[i]) };
	let inside = false;
	lines.forEach((line, i) => {
		const heading = masked[i] ? null : /^##[\t ]+(.+?)[\t ]*$/.exec(line);
		if (heading) inside = /^acceptance criteria$/i.test(heading[1].trim());
		else if (inside && !masked[i]) at.push(i);
	});
	return { marked: false, at };
}

/** The tool's own pattern inside a marked block; only there are criteria numbered (:729-738). */
const MARKED_ITEM = /^- \[([ x])\] (?:#(\d+) )?(.+)$/;
const PLAIN_ITEM = /^- \[([ x])\] ()(.+)$/;

/** A criterion is `- [ ] text` or `- [x] text` from the first column, and that one line. */
function criteria(body: string, statuses: Statuses): PlanNode[] {
	const lines = body.split(/\r?\n/);
	const { marked, at } = criteriaLines(lines);
	const item = marked ? MARKED_ITEM : PLAIN_ITEM;
	return at.flatMap((i): PlanNode[] => {
		const m = item.exec(lines[i]);
		const title = m?.[3].trim();
		if (!m || !title) return [];
		const status = m[1] === "x" ? statuses.done : statuses.open;
		return [{ title, status, type: "step", key: m[2] || undefined }];
	});
}

const paragraphs = (...parts: (string | undefined)[]) =>
	parts.filter(Boolean).join("\n\n");

function notes(it: Item): string {
	const depends = list(it.meta.dependencies).filter(Boolean);
	const description =
		section(it.body, "Description") ||
		(it.folder.endsWith("milestones") ? it.body.trim() : "");
	return paragraphs(
		depends.length ? `Depends on: ${depends.join(", ")}` : "",
		description,
	);
}

/** A draft's id is handed out again once it is promoted; its creation date tells them apart. */
const stableKey = (it: Item) => {
	if (!it.id) return undefined;
	const id = it.id.toUpperCase();
	return it.folder === "drafts" ? `${id}@${str(it.meta.created_date)}` : id;
};

function taskNode(it: Item, statuses: Statuses): PlanNode {
	return {
		title: it.title,
		status: statuses.of(it),
		type: "plan",
		notes: notes(it),
		key: it.id || undefined,
		stableKey: stableKey(it),
		source: it.path,
		children: criteria(it.body, statuses),
	};
}

/** Ids in the tool's order, by their numbers: 2, 2.1, 2.10, 10 (src/utils/task-sorting.ts:9-65). */
function byId(a: Item, b: Item): number {
	const [x, y] = [a, b].map((it) =>
		it.id
			.replace(/^[a-z]+-/i, "")
			.split(".")
			.map((n) => Number.parseInt(n, 10) || 0),
	);
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		const d = (x[i] ?? 0) - (y[i] ?? 0);
		if (d !== 0) return d;
	}
	return a.id.localeCompare(b.id, "en", { numeric: true, sensitivity: "base" });
}

interface Placed {
	item: Item;
	node: PlanNode;
}

const status = (p: Placed) => p.node.status;

/**
 * The order of `backlog task list`: the statuses as the config lists them,
 * then any other, and within one by ordinal, priority and id
 * (src/utils/task-sorting.ts:120-150, 196-221).
 */
function inListOrder(
	tasks: Placed[],
	statuses: Statuses,
	config: Config | undefined,
): Placed[] {
	const priorities = config?.priorities ?? DEFAULT_PRIORITIES;
	const ordinal = ({ meta }: Item) => {
		const n = Number(str(meta.ordinal) || Number.NaN);
		return Number.isNaN(n) ? Number.POSITIVE_INFINITY : n;
	};
	const ranks = new Map<string, number>();
	priorities.forEach((name, at) => {
		if (!ranks.has(name)) ranks.set(name, priorities.length - at);
	});
	const rank = ({ meta }: Item) => ranks.get(priority(str(meta.priority))) ?? 0;
	const sorted = [...tasks].sort((a, b) => {
		const [x, y] = [ordinal(a.item), ordinal(b.item)];
		if (x !== y) return x < y ? -1 : 1;
		return rank(b.item) - rank(a.item) || byId(a.item, b.item);
	});
	const section = new Map<string, number>();
	for (const s of [...statuses.listed, ...sorted.map(status)])
		if (!section.has(s)) section.set(s, section.size);
	const at = (p: Placed) => section.get(status(p)) ?? 0;
	return sorted.sort((a, b) => at(a) - at(b));
}

/**
 * A task id as the tool compares two: the prefix in one case, each number
 * without leading zeros. A bare number takes `prefix`: for a parent id, the
 * prefix of the subtask that names it (src/utils/task-id.ts:38-48,
 * src/utils/task-subtasks.ts:26-29).
 */
function canonical(id: string, prefix = "task"): string {
	const m = /^(?:([a-z]+)-)?(\d+(?:\.\d+)*)$/i.exec(id.trim());
	if (!m) return id.trim().toUpperCase();
	const numbers = m[2].split(".").map((n) => n.replace(/^0+(?=\d)/, ""));
	return `${(m[1] ?? prefix).toUpperCase()}-${numbers.join(".")}`;
}

/**
 * Finds the parent a task names. Of two tasks with one id the first is the
 * parent (src/utils/task-subtasks.ts:37-38).
 */
function parentFinder(placed: Placed[]): (p: Placed) => Placed | undefined {
	const byKey = new Map<string, Placed>();
	for (const p of placed) {
		const key = canonical(p.item.id);
		if (key && !byKey.has(key)) byKey.set(key, p);
	}
	return (p) => {
		const named = str(p.item.meta.parent_task_id);
		const prefix = /^[a-z]+(?=-)/i.exec(p.item.id)?.[0];
		return named ? byKey.get(canonical(named, prefix)) : undefined;
	};
}

/**
 * What a task takes from the chain of parents above it, worked out once per
 * task however long the chain: `own` answers for a task that knows, the others
 * take their parent's answer, `top` where the chain ends and `round` where it
 * comes round again.
 */
function fromChain<T>(
	parentOf: (p: Placed) => Placed | undefined,
	own: (p: Placed) => T | undefined,
	top: T,
	round: T,
): (p: Placed) => T {
	const known = new Map<Placed, T>();
	const answerAt = (at: Placed | undefined, path: Set<Placed>) => {
		if (!at) return top;
		if (path.has(at)) return round;
		return known.has(at) ? known.get(at) : own(at);
	};
	return (p) => {
		const path = new Set<Placed>();
		let at: Placed | undefined = p;
		let answer = answerAt(at, path);
		while (at && answer === undefined) {
			path.add(at);
			at = parentOf(at);
			answer = answerAt(at, path);
		}
		for (const passed of path) known.set(passed, answer as T);
		return answer as T;
	};
}

/**
 * Hang each subtask under its parent, in id order as the tool lists subtasks
 * (src/utils/task-subtasks.ts:15, 46). Returned are the other tasks, by the
 * milestone that holds them (null: none). A subtask that names a milestone
 * other than its parent's is one of them: the tool lists and counts it there.
 */
function nest(
	placed: Placed[],
	milestones: Milestones,
): Map<PlanNode | null, Placed[]> {
	const parentOf = parentFinder(placed);
	/** Do the parents above a task come round again. */
	const loops = fromChain<boolean>(parentOf, () => undefined, false, true);
	/** The milestone a task is in: the one it names, else its parent's. */
	const homeOf = fromChain<PlanNode | null>(
		parentOf,
		(p) => {
			const named = str(p.item.meta.milestone);
			return named ? milestones.get(named) : undefined;
		},
		null,
		null,
	);
	const tops = new Map<PlanNode | null, Placed[]>();
	for (const p of placed) {
		const parent = loops(p) ? undefined : parentOf(p);
		const home = homeOf(p);
		if (parent && home === homeOf(parent)) {
			parent.node.children?.push(p.node);
			parent.node.type = "phase";
			continue;
		}
		// As the tool's task view names the parent (src/formatters/task-plain-text.ts:164-167).
		if (parent)
			p.node.notes = paragraphs(
				`Parent: ${parent.item.id} - ${parent.item.title}`,
				p.node.notes,
			);
		const own = tops.get(home);
		if (own) own.push(p);
		else tops.set(home, [p]);
	}
	return tops;
}

function milestoneNode(title: string, key: string, it?: Item): PlanNode {
	return {
		title,
		status: "",
		type: "milestone",
		source: it?.path,
		notes: it ? notes(it) : undefined,
		key: it?.id || undefined,
		stableKey: `milestone:${key.toLowerCase()}`,
		children: [],
	};
}

/**
 * What a milestone is found by: its id, and "m-3" and "3" for "3", "m-3" or
 * "M-03" (src/core/milestone-lifecycle.ts:81-108, 591-603).
 */
function idKeys(name: string): string[] {
	const key = name.trim().toLowerCase();
	const number = /^(?:m-)?(\d+)$/.exec(key)?.[1].replace(/^0+(?=\d)/, "");
	return number ? [key, `m-${number}`, number] : [key];
}

/** The tasks a milestone counts: its own and those of the milestones under it. */
const tasksOf = (node: PlanNode): PlanNode[] =>
	node.type === "milestone" ? (node.children ?? []).flatMap(tasksOf) : [node];

/** The milestones of one backlog; a name that fits none gets one of its own. */
class Milestones {
	readonly groups: PlanNode[] = [];
	private readonly named = new Map<string, PlanNode>();
	private readonly nodes = new Map<Item, PlanNode>();
	private readonly archived = new Set<PlanNode>();
	/** The milestone file with an id; null when several have it. */
	private readonly byId = new Map<string, Item | null>();
	/** Those now shown under a workspace's milestone. */
	private readonly taken = new Set<PlanNode>();

	constructor(
		private readonly files: Item[],
		private readonly statuses: Statuses,
	) {
		for (const m of files) {
			const node = milestoneNode(m.title, m.id || m.title, m);
			if (m.folder === "archive/milestones") this.archived.add(node);
			this.nodes.set(m, node);
			this.groups.push(node);
			const id = m.id.trim().toLowerCase();
			this.byId.set(id, this.byId.has(id) ? null : m);
		}
		// A task may name one by its id or by a title no other has, and an
		// active one comes before an archived one (src/core/milestone-lifecycle.ts:527-569).
		const halves = [false, true].map((archived) =>
			files.filter((m) => (m.folder === "archive/milestones") === archived),
		);
		for (const m of halves.flat())
			for (const key of idKeys(m.id)) this.name(key, m);
		const taken = new Set<string>();
		for (const half of halves) this.nameByTitle(half, taken);
	}

	private nameByTitle(half: Item[], taken: Set<string>): void {
		const titles = half.map((m) => m.title.trim().toLowerCase());
		const times = new Map<string, number>();
		for (const t of titles) times.set(t, (times.get(t) ?? 0) + 1);
		half.forEach((m, i) => {
			if (!taken.has(titles[i]) && times.get(titles[i]) === 1)
				this.name(titles[i], m);
		});
		for (const t of titles) taken.add(t);
	}

	private name(key: string, m: Item): void {
		const node = this.nodes.get(m);
		if (key && node && !this.named.has(key)) this.named.set(key, node);
	}

	get(name: string): PlanNode {
		for (const key of idKeys(name)) {
			const found = this.named.get(key);
			if (found) return found;
		}
		const group = milestoneNode(name, name);
		this.named.set(name.trim().toLowerCase(), group);
		this.groups.push(group);
		return group;
	}

	/** Each link of a workspace's milestone to a project's: `project::id#creation_key`. */
	get links(): { from: PlanNode; to: string }[] {
		return this.files.flatMap((m) => {
			const from = this.nodes.get(m);
			const links = list(m.meta.project_milestones);
			return from ? links.map((to) => ({ from, to })) : [];
		});
	}

	/**
	 * The one milestone with this id, to be shown under the workspace's that
	 * links to it. The link holds while the creation key is the same
	 * (src/core/milestone-links.ts:131-153).
	 */
	take(id: string, creationKey: string | undefined): PlanNode | undefined {
		const m = this.byId.get(id.trim().toLowerCase());
		const node = m && this.nodes.get(m);
		const same = (str(m?.meta.creation_key) || undefined) === creationKey;
		if (!node || !this.isShown(node) || !same) return undefined;
		this.taken.add(node);
		node.status = this.statuses.rollUp(tasksOf(node));
		return node;
	}

	/** An archived milestone shows only while some task still names it. */
	private isShown(g: PlanNode): boolean {
		if (this.taken.has(g)) return false;
		return Boolean(g.children?.length) || !this.archived.has(g);
	}

	shown(): PlanNode[] {
		const shown = this.groups.filter((g) => this.isShown(g));
		for (const g of shown) g.status = this.statuses.rollUp(tasksOf(g));
		return shown;
	}
}

/** The milestones and the tasks outside them of one backlog folder. */
function tree(items: Item[], statuses: Statuses, config?: Config) {
	const sorted = [...items].sort(byId);
	const place = (...folders: Folder[]) =>
		sorted
			.filter((i) => folders.includes(i.folder))
			.map((i) => ({ item: i, node: taskNode(i, statuses) }));
	const milestones = new Milestones(
		sorted.filter((i) => i.folder.endsWith("milestones")),
		statuses,
	);
	const loose: PlanNode[] = [];
	for (const [home, tasks] of nest(place("tasks", "completed"), milestones))
		for (const { node } of inListOrder(tasks, statuses, config))
			(home?.children ?? loose).push(node);
	const drafts = place("drafts").map((p) => p.node);
	if (drafts.length > 0)
		loose.push({
			title: "Drafts",
			status: statuses.rollUp(drafts),
			type: "phase",
			stableKey: "group:drafts",
			children: drafts,
		});
	return { milestones, loose };
}

interface Group extends ReturnType<typeof tree> {
	project: Project;
	statuses: Statuses;
}

/** The name of a project in its workspace: its folder's (src/file-system/workspace.ts:44-52, 126). */
const projectKey = ({ root }: Project) =>
	(root.split("/").at(-1) ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/^[-_]+|[-_]+$/g, "");

/** The projects a workspace mounts, by the name its links use; of two with one name, the first. */
function mountedByKey(
	project: Project,
	byRoot: Map<string, Group>,
): Map<string, Group> {
	const out = new Map<string, Group>();
	for (const g of mounted(project, byRoot).reverse())
		out.set(projectKey(g.project), g);
	return out;
}

/**
 * A workspace's milestone shows the project milestones it links to under it,
 * named as `backlog milestone list` names them: "[web] Launch"
 * (src/core/milestone-links.ts:63-103).
 */
function link(groups: Group[]): void {
	const byRoot = new Map(groups.map((g) => [g.project.root, g]));
	for (const { project, milestones } of groups) {
		const targets = mountedByKey(project, byRoot);
		for (const { from, to } of milestones.links) {
			const m = /^([^:]*)::([^#]*)(?:#(.*))?$/.exec(to);
			const key = m?.[1].toLowerCase() ?? "";
			const node = m && targets.get(key)?.milestones.take(m[2], m[3]);
			if (!node) continue;
			node.title = `[${key}] ${node.title}`;
			node.stableKey = `milestone:${key}::${m[2].toLowerCase()}`;
			from.children?.push(node);
		}
	}
}

/**
 * Is this a file the tool lists: `<prefix>-*.md` for a task, `draft-*.md`,
 * `m-*.md`, in lower case (src/file-system/operations.ts:1487-1491, 1687,
 * 2812). Archived tasks it lists only under `--archived`.
 */
function listed(file: PlanFile, { config }: Project): boolean {
	const [, , folder, name] = ENTRY.exec(file.path) ?? [];
	if (!name || folder === "archive/tasks") return false;
	if (folder === "drafts") return name.startsWith("draft-");
	if (folder.endsWith("milestones")) return name.startsWith("m-");
	return config ? name.startsWith(`${config.prefix}-`) : /^[a-z]+-/.test(name);
}

function read(files: PlanFile[]) {
	const problems: PlanProblem[] = [];
	const configs = new Map<string, Config>();
	const entries = new Map<string, PlanFile[]>();
	for (const file of files) {
		if (CONFIG.test(file.path)) {
			configs.set(file.path, config(file));
			continue;
		}
		const root = ENTRY.exec(file.path)?.[1] ?? "";
		const own = entries.get(root);
		if (own) own.push(file);
		else entries.set(root, [file]);
	}
	const all = new StatusList();
	const groups = inWorkspaceOrder(projectsOf(configs, new Set(entries.keys())))
		.filter((project) => entries.has(project.folder))
		.map((project): Group => {
			const statuses = new Statuses(all, project.config?.statuses);
			const items = (entries.get(project.folder) ?? [])
				.filter((file) => listed(file, project))
				.flatMap((file) => item(file, problems) ?? []);
			return { project, statuses, ...tree(items, statuses, project.config) };
		});
	link(groups);
	const shown = groups
		.map((g) => ({ ...g, children: [...g.milestones.shown(), ...g.loose] }))
		.filter((g) => g.children.length > 0);
	const nodes =
		shown.length === 1
			? shown[0].children
			: shown.map((g) => ({
					title: g.project.config?.name || g.project.folder || "Backlog",
					status: g.statuses.rollUp(g.children),
					type: "phase",
					stableKey: `root:${g.project.folder}`,
					children: g.children,
				}));
	return { nodes, statuses: all.all, problems };
}

export const backlogReader: PlanReader = {
	format: "backlog",
	label: "Backlog.md",
	matches,
	read,
};
