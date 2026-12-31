/**
 * Backlog.md (MrLesk/Backlog.md): one markdown file per task, draft or
 * milestone, with YAML front matter, under `backlog/` (or `.backlog/`, or a
 * configured folder). Statuses are the ones the files and config name.
 */
import { inner, stripSpans } from "../text";
import type {
	Category,
	PlanFile,
	PlanNode,
	PlanProblem,
	PlanReader,
	PlanStatus,
} from "../types";

type Yaml = Record<string, string | string[]>;
type Folder = "tasks" | "completed" | "drafts" | "milestones" | "archive/tasks";

interface Config {
	dir: string;
	name: string;
	directory: string;
	statuses: string[];
	defaultStatus: string;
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
const CONFIG = /(^|\/)\.?backlog\/config\.ya?ml$|^backlog\.config\.ya?ml$/;
const ENTRY =
	/^(?:(.*?)\/)?(tasks|completed|drafts|milestones|archive\/tasks)\/([^/]+)\.md$/;
/** "task-12 - Title": distinctive enough to claim in a renamed backlog folder. */
const NUMBERED = /^[a-z]+-\d+(\.\d+)* - /i;

function matches(path: string): boolean {
	if (SKIPPED.test(path)) return false;
	if (CONFIG.test(path)) return true;
	const m = ENTRY.exec(path);
	if (!m || /^readme$/i.test(m[3])) return false;
	const root = m[1] ?? "";
	// Of the archive, only tasks and milestones are read.
	if (/(^|\/)archive$/.test(root) && m[2] !== "milestones") return false;
	return /(^|\/)\.?backlog(\/archive)?$/.test(root) || NUMBERED.test(m[3]);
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

function config(file: PlanFile): Config {
	const y = yaml(file.text);
	const parent = file.path.split("/").slice(0, -1).join("/");
	return {
		dir: parent,
		name: str(y.project_name),
		directory: str(y.backlog_directory ?? y.backlogDirectory).replace(
			/^\.\/|\/$/g,
			"",
		),
		statuses: list(y.statuses).filter(Boolean),
		defaultStatus: str(y.default_status),
	};
}

function configFor(root: string, configs: Config[]): Config | undefined {
	const inside = (c: Config) =>
		c.dir === "" || root === c.dir || root.startsWith(`${c.dir}/`);
	return (
		configs.find((c) => c.dir === root) ??
		configs.find((c) => c.directory === root) ??
		configs.filter(inside).sort((a, b) => b.dir.length - a.dir.length)[0]
	);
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

function category(name: string, order: string[]): Category {
	const named = CATEGORIES.find(([, pattern]) => pattern.test(name));
	if (named) return named[0];
	const at = order.indexOf(name);
	if (at === 0) return "open";
	return at === order.length - 1 && at > 0 ? "done" : "active";
}

/** The statuses one backlog folder uses, spelled as its config spells them. */
class Statuses {
	constructor(
		private readonly all: Map<string, PlanStatus>,
		private readonly config: Config | undefined,
	) {
		for (const name of this.order) this.add(name);
	}

	private get order() {
		return this.config?.statuses ?? [];
	}

	add(name: string): string {
		const lower = name.toLowerCase();
		const id = this.order.find((s) => s.toLowerCase() === lower) ?? name;
		if (!this.all.has(id))
			this.all.set(id, { id, label: id, category: category(id, this.order) });
		return id;
	}

	private first(wanted: Category, fallback: string): string {
		const found = this.order.find((s) => category(s, this.order) === wanted);
		return this.add(found ?? fallback);
	}

	get open() {
		return this.config?.defaultStatus
			? this.add(this.config.defaultStatus)
			: this.first("open", "To Do");
	}

	get done() {
		return this.first("done", "Done");
	}

	of(it: Item): string {
		const named = str(it.meta.status);
		if (named) return this.add(named);
		if (it.folder === "drafts") return this.add("Draft");
		return it.folder === "completed" ? this.done : this.open;
	}

	/** A group's status: all done, any started, else open. */
	rollUp(nodes: PlanNode[]): string {
		const of = nodes.map((n) => this.all.get(n.status)?.category);
		if (of.length > 0 && of.every((c) => c === "done")) return this.done;
		if (of.some((c) => c === "done" || c === "active"))
			return this.first("active", "In Progress");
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

function criteria(body: string, statuses: Statuses): PlanNode[] {
	const marked = inner(body, "<!-- AC:BEGIN -->", "<!-- AC:END -->");
	const found: { done: boolean; key?: string; text: string }[] = [];
	let open = false;
	for (const line of (marked ?? section(body, "Acceptance Criteria")).split(
		/\r?\n/,
	)) {
		const m = /^[-*] +\[([ xX])\] +(?:#(\d+) +)?(.*)$/.exec(line);
		if (m) found.push({ done: m[1] !== " ", key: m[2], text: m[3] });
		else if (open && /^\s+[^-*\s]/.test(line))
			found[found.length - 1].text += ` ${line.trim()}`;
		open = m !== null || (open && /^\s+\S/.test(line));
	}
	return found
		.filter((c) => c.text.trim())
		.map((c) => ({
			title: c.text.trim(),
			status: c.done ? statuses.done : statuses.open,
			type: "step",
			key: c.key,
		}));
}

function notes(it: Item): string {
	const depends = list(it.meta.dependencies).filter(Boolean);
	const description =
		section(it.body, "Description") ||
		(it.folder === "milestones" ? it.body.trim() : "");
	return [
		depends.length ? `Depends on: ${depends.join(", ")}` : "",
		description,
	]
		.filter(Boolean)
		.join("\n\n");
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

const byNumber = (a: Item, b: Item) =>
	a.id.localeCompare(b.id, "en", { numeric: true });

interface Placed {
	item: Item;
	node: PlanNode;
}

/** Hang each subtask under its parent; return the tasks that have none. */
function nest(placed: Placed[]): Placed[] {
	const byId = new Map(placed.map((p) => [p.item.id.toUpperCase(), p]));
	const parentOf = (p: Placed) =>
		byId.get(str(p.item.meta.parent_task_id).toUpperCase());
	const loops = (p: Placed) => {
		const seen = new Set<Placed>();
		for (let at: Placed | undefined = p; at; at = parentOf(at)) {
			if (seen.has(at)) return true;
			seen.add(at);
		}
		return false;
	};
	return placed.filter((p) => {
		const parent = loops(p) ? undefined : parentOf(p);
		if (!parent) return true;
		parent.node.children?.push(p.node);
		parent.node.type = "phase";
		return false;
	});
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

/** The milestones of one backlog, found by id or by title; unknown names get one. */
class Milestones {
	readonly groups: PlanNode[] = [];
	private readonly named = new Map<string, PlanNode>();
	private readonly archived = new Set<PlanNode>();

	constructor(files: Item[]) {
		for (const m of files) {
			const node = milestoneNode(m.title, m.id || m.title, m);
			if (m.root.endsWith("archive")) this.archived.add(node);
			this.groups.push(node);
			for (const name of [m.id, m.title])
				this.named.set(name.toLowerCase(), node);
		}
	}

	get(name: string): PlanNode {
		const found = this.named.get(name.toLowerCase());
		if (found) return found;
		const group = milestoneNode(name, name);
		this.named.set(name.toLowerCase(), group);
		this.groups.push(group);
		return group;
	}

	/** An archived milestone shows only while some task still names it. */
	shown(statuses: Statuses): PlanNode[] {
		const shown = this.groups.filter(
			(g) => g.children?.length || !this.archived.has(g),
		);
		for (const g of shown) g.status = statuses.rollUp(g.children ?? []);
		return shown;
	}
}

/** Put each top task under its milestone. */
function byMilestone(
	tasks: Placed[],
	files: Item[],
	statuses: Statuses,
): PlanNode[] {
	const milestones = new Milestones(files);
	const loose: PlanNode[] = [];
	for (const { item: it, node } of tasks) {
		const name = str(it.meta.milestone);
		if (name) milestones.get(name).children?.push(node);
		else loose.push(node);
	}
	return [...milestones.shown(statuses), ...loose];
}

/** The tree of one backlog folder. */
function tree(items: Item[], statuses: Statuses): PlanNode[] {
	const sorted = [...items].sort(byNumber);
	const place = (...folders: Folder[]) =>
		sorted
			.filter((i) => folders.includes(i.folder))
			.map((i) => ({ item: i, node: taskNode(i, statuses) }));
	// The archive holds cancelled and duplicate work; only finished tasks still count.
	const finished = place("archive/tasks").filter(
		(p) => p.node.status === statuses.done,
	);
	const tasks = nest([...place("tasks", "completed"), ...finished]);
	const nodes = byMilestone(
		tasks,
		sorted.filter((i) => i.folder === "milestones"),
		statuses,
	);
	const drafts = place("drafts").map((p) => p.node);
	if (drafts.length > 0)
		nodes.push({
			title: "Drafts",
			status: statuses.rollUp(drafts),
			type: "phase",
			stableKey: "group:drafts",
			children: drafts,
		});
	return nodes;
}

function read(files: PlanFile[]) {
	const problems: PlanProblem[] = [];
	const configs: Config[] = [];
	const roots = new Map<string, Item[]>();
	for (const file of files) {
		if (CONFIG.test(file.path)) {
			configs.push(config(file));
			continue;
		}
		const it = item(file, problems);
		if (!it) continue;
		// Archived milestones sit in archive/milestones, beside the live ones.
		const root =
			it.folder === "milestones"
				? it.root.replace(/(^|\/)archive$/, "")
				: it.root;
		const own = roots.get(root);
		if (own) own.push(it);
		else roots.set(root, [it]);
	}
	const all = new Map<string, PlanStatus>();
	const groups = [...roots].sort().map(([root, items]) => {
		const own = configFor(root, configs);
		const statuses = new Statuses(all, own);
		const children = tree(items, statuses);
		return {
			root,
			name: own?.dir === root ? own.name : "",
			children,
			statuses,
		};
	});
	const nodes =
		groups.length === 1
			? groups[0].children
			: groups.map((g) => ({
					title: g.name || g.root || "Backlog",
					status: g.statuses.rollUp(g.children),
					type: "phase",
					stableKey: `root:${g.root}`,
					children: g.children,
				}));
	return { nodes, statuses: [...all.values()], problems };
}

export const backlogReader: PlanReader = {
	format: "backlog",
	label: "Backlog.md",
	matches,
	read,
};
