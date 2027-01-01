/**
 * Task Master: `.taskmaster/tasks/tasks.json` (older projects: `tasks/tasks.json`),
 * flat `{tasks: []}` or tagged `{"<tag>": {tasks: []}}`, with the current tag in
 * `.taskmaster/state.json`. `.taskmaster/config.json` says when the tasks are
 * kept in the tool's hosted service instead.
 */
import type {
	Category,
	PlanFile,
	PlanNode,
	PlanProblem,
	PlanReader,
	PlanStatus,
} from "../types";

type Json = Record<string, unknown>;

interface Tag {
	name: string;
	description: string;
	items: Json[];
}

interface Source {
	/** Directory that holds `.taskmaster/` or `tasks/`; "" or ends in "/". */
	root: string;
	tags: Tag[];
	path: string;
}

const TASKS_FILE = /(^|\/)(\.taskmaster\/)?tasks\/tasks\.json$/;
const STATE_FILE = /(^|\/)\.taskmaster\/state\.json$/;
const CONFIG_FILE = /(^|\/)\.taskmaster\/config\.json$/;
const NOT_PLANS =
	/(^|\/)(node_modules|vendor|templates|fixtures|__fixtures__|test-fixtures|testdata)\//;

const CATEGORIES: [RegExp, Category][] = [
	[/^(done|complete|completed|cancelled|canceled)$/, "done"],
	[/^(in[-_ ]?progress|active|doing)$/, "active"],
	[/^(review|in[-_ ]?review|blocked|deferred|on[-_ ]?hold)$/, "waiting"],
];

const isObject = (v: unknown): v is Json =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** `{}` is the file the tool creates before its first write: no tasks yet. */
const isEmptyObject = (v: unknown): boolean =>
	isObject(v) && Object.keys(v).length === 0;

const objects = (v: unknown): Json[] =>
	Array.isArray(v) ? v.filter(isObject) : [];

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const idOf = (item: Json): string =>
	typeof item.id === "number" ? String(item.id) : text(item.id);

function tagsOf(data: unknown): Tag[] | null {
	if (Array.isArray(data))
		return [{ name: "master", description: "", items: objects(data) }];
	if (!isObject(data)) return null;
	const flat = Array.isArray(data.tasks);
	const entries = flat ? [["master", data] as const] : Object.entries(data);
	const tags: Tag[] = [];
	for (const [name, value] of entries) {
		if (!isObject(value) || !Array.isArray(value.tasks)) continue;
		const meta = isObject(value.metadata) ? value.metadata : {};
		tags.push({
			name,
			description: text(meta.description),
			items: objects(value.tasks),
		});
	}
	return tags.length > 0 ? tags : null;
}

/** A `tasks/tasks.json` outside `.taskmaster` may belong to anything. */
const looksLikeTaskMaster = (tags: Tag[]): boolean =>
	tags.some((tag) =>
		tag.items.some((item) => idOf(item) !== "" && text(item.title) !== ""),
	);

/** The parsed JSON, or why it is none. */
function parseJson(raw: string): { data?: unknown; error?: string } {
	try {
		return { data: JSON.parse(raw) };
	} catch (err) {
		return { error: `not valid JSON: ${String(err)}` };
	}
}

/** A file under `.taskmaster` must be a task list; any other may be foreign. */
function parseTags(
	raw: string,
	own: boolean,
): { tags?: Tag[]; problem?: string } {
	const { data, error } = parseJson(raw);
	if (error) return own || raw.includes('"tasks"') ? { problem: error } : {};
	const tags = isEmptyObject(data) ? [] : tagsOf(data);
	if (own) return tags ? { tags } : { problem: "no task list in this file" };
	return tags && looksLikeTaskMaster(tags) ? { tags } : {};
}

function parseSource(file: PlanFile, problems: PlanProblem[]): Source | null {
	const match = TASKS_FILE.exec(file.path);
	if (!match || !file.text.trim()) return null;
	const { tags, problem } = parseTags(file.text, match[2] !== undefined);
	if (problem) problems.push({ path: file.path, message: problem });
	const root = file.path.slice(0, match.index + match[1].length);
	return tags ? { root, tags, path: file.path } : null;
}

/** One source per root: `.taskmaster/` supersedes a left-over `tasks/`. */
function sourcesOf(files: PlanFile[], problems: PlanProblem[]): Source[] {
	const own = (f: PlanFile) => f.path.includes(".taskmaster/");
	const byRoot = new Map<string, Source>();
	for (const file of [...files].sort(
		(a, b) => Number(own(b)) - Number(own(a)),
	)) {
		const source = parseSource(file, problems);
		if (source && !byRoot.has(source.root)) byRoot.set(source.root, source);
	}
	return [...byRoot.values()].sort((a, b) => a.root.localeCompare(b.root));
}

function currentTags(
	files: PlanFile[],
	problems: PlanProblem[],
): Map<string, string> {
	const current = new Map<string, string>();
	for (const file of files) {
		if (!STATE_FILE.test(file.path)) continue;
		const { data, error } = parseJson(file.text);
		if (error) problems.push({ path: file.path, message: error });
		const tag = text((data as Json | undefined)?.currentTag);
		if (tag)
			current.set(file.path.slice(0, -".taskmaster/state.json".length), tag);
	}
	return current;
}

const HOSTED =
	'the tasks are kept in Task Master\'s hosted service (storage type "api"), not in this folder; a tasks.json here may be an old copy';

/**
 * With `storage.type: "api"` in config.json the tool reads the tasks from its
 * hosted service and never from the project (task-master-ai 0.43.1,
 * packages/tm-core/src/modules/storage/services/storage-factory.ts:63-107;
 * `init` writes the setting, scripts/init.js:736-746).
 */
function hostedProblems(files: PlanFile[]): PlanProblem[] {
	return files
		.filter((file) => {
			if (!CONFIG_FILE.test(file.path)) return false;
			const { data } = parseJson(file.text);
			return (
				isObject(data) && isObject(data.storage) && data.storage.type === "api"
			);
		})
		.map(({ path }) => ({ path, message: HOSTED, notice: true }));
}

class Statuses {
	readonly all = new Map<string, PlanStatus>();

	use(value: unknown): string {
		const id = text(value).toLowerCase() || "pending";
		if (!this.all.has(id)) {
			const category = CATEGORIES.find(([re]) => re.test(id))?.[1] ?? "open";
			const label = id.charAt(0).toUpperCase() + id.slice(1);
			this.all.set(id, { id, label, category });
		}
		return id;
	}

	category(node: PlanNode): Category {
		return this.all.get(node.status)?.category ?? "open";
	}

	/** A group's status, from its children. */
	rollUp(nodes: PlanNode[]): string {
		const of = nodes.map((n) => this.category(n));
		if (of.length > 0 && of.every((c) => c === "done")) return this.use("done");
		const started = of.some((c) => c === "done" || c === "active");
		return this.use(started ? "in-progress" : "pending");
	}

	/** Its own status, except that a pending task with started subtasks is under way. */
	task(own: unknown, children: PlanNode[]): string {
		const id = this.use(own);
		if (id !== "pending" || children.length === 0) return id;
		const started = children.some((n) =>
			["done", "active"].includes(this.category(n)),
		);
		return started ? this.use("in-progress") : id;
	}
}

function titleOf(item: Json, key: string): string {
	const raw = text(item.title) || text(item.name) || text(item.description);
	const title = raw
		.split("\n")[0]
		.replace(/^\[[ xX]\]\s*/, "")
		.replace(/^(sub)?task\s+[\d.]+\s*[:\-–]\s*/i, "")
		.replace(/\*\*/g, "")
		.trim();
	return title || `Task ${key}`.trim();
}

function notesOf(item: Json): string {
	const deps = Array.isArray(item.dependencies)
		? item.dependencies.join(", ")
		: "";
	return [
		text(item.description),
		text(item.details),
		deps && `Depends on: ${deps}`,
	]
		.filter(Boolean)
		.join("\n\n");
}

/** Siblings, keyed by their dotted id. A repeated id is no identity at all. */
function taskNodes(
	items: Json[],
	scope: string,
	parent: string,
	statuses: Statuses,
): PlanNode[] {
	const count = new Map<string, number>();
	for (const item of items)
		count.set(idOf(item), (count.get(idOf(item)) ?? 0) + 1);
	return items.map((item) => {
		const id = idOf(item);
		const key = id && parent ? `${parent}.${id}` : id;
		const children = taskNodes(objects(item.subtasks), scope, key, statuses);
		const node: PlanNode = {
			title: titleOf(item, key),
			status: statuses.task(item.status, children),
			type: children.length > 0 ? "plan" : "step",
			notes: notesOf(item),
		};
		if (id) node.key = key;
		if (id && count.get(id) === 1) node.stableKey = `${scope}${key}`;
		if (children.length > 0) node.children = children;
		return node;
	});
}

function group(
	title: string,
	stableKey: string,
	children: PlanNode[],
	statuses: Statuses,
): PlanNode {
	return {
		title,
		stableKey,
		type: "milestone",
		status: statuses.rollUp(children),
		children,
	};
}

/** The tasks of one file: bare when it has a single tag, else one group per tag. */
function sourceNodes(
	source: Source,
	current: string | undefined,
	statuses: Statuses,
): PlanNode[] {
	const { root, tags, path } = source;
	const tasksOf = (tag: Tag) =>
		taskNodes(tag.items, `${root}#${tag.name}#`, "", statuses).map((n) => ({
			...n,
			source: path,
		}));
	if (tags.length === 1) return tasksOf(tags[0]);
	return tags.map((tag) => {
		const node = group(
			tag.name,
			`${root}#tag:${tag.name}`,
			tasksOf(tag),
			statuses,
		);
		const isCurrent = tag.name === current;
		if (isCurrent && statuses.category(node) === "open")
			node.status = statuses.use("in-progress");
		node.notes = [isCurrent ? "Current tag." : "", tag.description]
			.filter(Boolean)
			.join("\n\n");
		return node;
	});
}

export const taskMasterReader: PlanReader = {
	format: "task-master",
	label: "Task Master",
	matches: (path) =>
		(TASKS_FILE.test(path) ||
			STATE_FILE.test(path) ||
			CONFIG_FILE.test(path)) &&
		!NOT_PLANS.test(path),
	read(files) {
		const problems = hostedProblems(files);
		const statuses = new Statuses();
		const current = currentTags(files, problems);
		const sources = sourcesOf(files, problems);
		const nodes = sources.flatMap((source) => {
			const own = sourceNodes(source, current.get(source.root), statuses);
			if (sources.length === 1 && own.length > 0) return own;
			const title = source.root.slice(0, -1) || "Tasks";
			return [group(title, `${source.root}#file`, own, statuses)];
		});
		return { nodes, statuses: [...statuses.all.values()], problems };
	},
};
