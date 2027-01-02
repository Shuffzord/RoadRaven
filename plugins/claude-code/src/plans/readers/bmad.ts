/**
 * BMad Method 7's ticket tree, checked against 7.3.0: container files,
 * `tickets/tickets.toml`, leaf files and result files under the plan root.
 * A rule that copies the tool names its lines in the tool's `tickets.py`.
 */
import { isAbsolute, relative } from "node:path";
import { parse as parseToml } from "smol-toml";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import type {
	Category,
	PlanFile,
	PlanNode,
	PlanProblem,
	PlanReader,
	PlanResult,
	PlanStatus,
} from "../types";

/* ---------- which files ---------- */

/** tickets.py:77. */
const CONTAINER_DIR = /^(program|initiative|epic)-[^/]+$/;
/** tickets.py:78. */
const LEAF_NAME = /^(story|spike|bug)-.+\.md$/;
/**
 * A container's own files, and all of its `tickets/` folder. Files beside the
 * container file under a leaf's name are the layout the tool refuses.
 */
const TREE_FILE =
	/(^|\/)((program|initiative|epic)-[^/]+)\/(\2(-[^/]+)?\.md|tickets\.toml|(story|spike|bug)-[^/]+\.md|tickets\/(tickets\.toml|[^/]+\.md))$/;
/** The files of a tree that BMad's own names tell, in whatever folder a project keeps its plan. */
const NAMED_FILE =
	/(^|\/)(((program|initiative|epic)-[^/]+)\/(\3\.md|(tickets\/)?(tickets\.toml|(story|spike|bug)-[^/]+\.md))|backlog\/(tickets\.toml|(story|spike|bug)-[^/]+\.md))$/;
/** The folder the installer gives a plan, and its backlog, where a file has any name. */
const OUTPUT_DIR = /(^|\/)_bmad-output\//;
const OUTPUT_BACKLOG = /(^|\/)_bmad-output\/backlog\/[^/]+\.md$/;
const CONFIG_FILE =
	/(^|\/)_bmad\/(config|custom\/config|custom\/config\.user)\.toml$/;
/** What BMad 6 kept its plan in (the tool's migration-1.toml:12). */
const V6_FILE = /(^|\/)(sprint-status\.ya?ml|planning-artifacts\/epics\.md)$/;
/** The migration's backup and archives hold no live plan (migration-1.toml:23, 154). */
const NOT_LIVE = /(^|\/)(\.v6-v7-migration-backup-[^/]*|archive-v6|archive)\//;
/** Copies of plans kept as test data, templates and examples are no plan of this repo. */
const COPIES =
	/(^|\/)(node_modules|vendor|templates?|fixtures|__fixtures__|testdata|examples?)\//i;

const inOutput = (path: string) =>
	OUTPUT_BACKLOG.test(path) || (OUTPUT_DIR.test(path) && TREE_FILE.test(path));

/**
 * By name: a file under `_bmad-output/`, and elsewhere only what BMad's names
 * tell, so a checklist in a folder that merely looks like a tree stays a checklist.
 */
const matches = (path: string) =>
	!COPIES.test(path) &&
	(NAMED_FILE.test(path) ||
		inOutput(path) ||
		((CONFIG_FILE.test(path) || V6_FILE.test(path)) && !NOT_LIVE.test(path)));

/* ---------- statuses ---------- */

/** The tool's words (tickets.py:61-62) and `planned`, in the category of the state it derives (64-74). */
const STATUS: Record<string, [label: string, category: Category]> = {
	planned: ["Planned", "open"],
	backlog: ["Backlog", "open"],
	draft: ["Draft", "open"],
	"ready-for-dev": ["Ready for Dev", "open"],
	"in-progress": ["In Progress", "active"],
	blocked: ["Blocked", "waiting"],
	"in-review": ["In Review", "waiting"],
	built: ["Built", "waiting"],
	review: ["Review", "waiting"],
	done: ["Done", "done"],
	dropped: ["Dropped", "done"],
};
const STATUSES: PlanStatus[] = Object.entries(STATUS).map(
	([id, [label, category]]) => ({ id, label, category }),
);
const LEAF_STATUSES = [
	"draft",
	"ready-for-dev",
	"in-progress",
	"in-review",
	"built",
	"done",
	"blocked",
	"dropped",
];
const STATES = ["backlog", "in-progress", "review", "done", "dropped"];
const CONTAINER_STATUSES = ["in-progress", "done", "dropped"];
const CONTAINER_TYPES = ["program", "initiative", "epic"];
const LEAF_TYPES = ["story", "spike", "bug"];

/** A container whose file names no status: all closed, some started, or neither. */
function derived(children: PlanNode[]): string {
	const of = children.map((c) => STATUS[c.status][1]);
	if (of.length > 0 && of.every((c) => c === "done")) return "done";
	return of.some((c) => c !== "open") ? "in-progress" : "planned";
}

/* ---------- the files, as folders ---------- */

interface Tree {
	text: Map<string, string>;
	/** The names of a folder's files, and of its folders that hold one. */
	files: Map<string, string[]>;
	dirs: Map<string, Set<string>>;
}

const join = (...parts: string[]) => parts.filter(Boolean).join("/");
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function indexOf(files: PlanFile[]): Tree {
	const tree: Tree = { text: new Map(), files: new Map(), dirs: new Map() };
	for (const { path, text } of files) {
		tree.text.set(path, text);
		const parts = path.split("/");
		const name = parts.pop() as string;
		parts.forEach((part, depth) => {
			const dir = parts.slice(0, depth).join("/");
			tree.dirs.set(dir, (tree.dirs.get(dir) ?? new Set()).add(part));
		});
		const dir = parts.join("/");
		const names = tree.files.get(dir);
		if (names) names.push(name);
		else tree.files.set(dir, [name]);
	}
	for (const names of tree.files.values()) names.sort();
	return tree;
}

/* ---------- values ---------- */

type Id = number | string;
type Fields = Record<string, unknown>;

/** What the tool refuses, and so shows nothing of (its `TicketError`). */
class Refused extends Error {
	constructor(
		readonly path: string,
		message: string,
	) {
		super(message);
	}
}

const isFields = (value: unknown): value is Fields =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) =>
	value === undefined || value === null ? "" : String(value);
const list = (value: unknown) => (Array.isArray(value) ? value : []);
/** A file's value in a message: its first line, cut short. */
function brief(text: string): string {
	const line = text.split(/\r?\n/, 1)[0];
	return line === text && text.length <= 60 ? text : `${line.slice(0, 60)}…`;
}
/** A value as the tool's messages write it. */
function quoted(value: unknown): string {
	if (typeof value === "string") return `'${brief(value)}'`;
	return brief(str(value)) || "None";
}

/** An id as the tool compares it (tickets.py:274-283): a digits-only text is the number. */
function idOf(value: unknown): Id | undefined {
	if (typeof value === "bigint") return Number(value);
	if (typeof value !== "string" || !/^[0-9A-Za-z]+$/.test(value))
		return undefined;
	if (value === "true" || value === "false") return undefined;
	return /^[0-9]+$/.test(value) ? Number(value) : value;
}

function oneOf(
	value: unknown,
	allowed: string[],
	path: string,
	field: string,
): string {
	if (value === undefined || value === "") return "";
	if (typeof value !== "string" || !allowed.includes(value))
		throw new Refused(
			path,
			`${field} ${quoted(value)} is not one of ${allowed.join(", ")}`,
		);
	return value;
}

/** TOML as the tool types it: a whole number is a `bigint`, a `number` is one written with a point. */
function toml(text: string): Fields | undefined {
	try {
		return parseToml(text, { integersAsBigInt: true });
	} catch {
		return undefined;
	}
}

/** The tool's typing (frontmatter.py:28-37): null, true, false and whole numbers, as `toml` gives them; all else is text. */
function typed(node: unknown): unknown {
	if (isSeq(node)) return node.items.map(typed);
	if (!isScalar(node) || typeof node.value !== "string") return "";
	const { value } = node;
	if (node.type !== "PLAIN") return value;
	if (/^(~|null|Null|NULL|)$/.test(value)) return "";
	if (value === "true" || value === "false") return value === "true";
	return /^-?(0|[1-9][0-9]*)$/.test(value) ? BigInt(value) : value;
}

const OPEN_FENCE = /^---[ \t]*(\r?\n|$)/;
const CLOSE_FENCE = /^---[ \t]*(\r?\n|(?![\s\S]))/m;

/** The YAML between the fences and the text after them (frontmatter.py:15-24). */
function split(text: string): [block: string, body: string] | undefined {
	const open = OPEN_FENCE.exec(text);
	const rest = open ? text.slice(open[0].length) : "";
	const close = open ? CLOSE_FENCE.exec(rest) : null;
	if (!close) return undefined;
	return [
		rest.slice(0, close.index),
		rest.slice(close.index + close[0].length),
	];
}

/** A file's frontmatter (tickets.py:125-143); none is `{}`, YAML the tool cannot read is refused. */
function frontmatter(text: string, path: string): Fields {
	const block = split(text)?.[0];
	if (block === undefined) return {};
	let contents: unknown;
	try {
		const doc = parseDocument(block, { schema: "failsafe", uniqueKeys: false });
		if (doc.errors.length > 0) throw doc.errors[0];
		contents = doc.contents;
	} catch {
		throw new Refused(path, "frontmatter is not valid YAML");
	}
	if (contents === null) return {};
	if (!isMap(contents))
		throw new Refused(path, "frontmatter is not `key: value` lines");
	const fields: Fields = {};
	for (const { key, value } of contents.items)
		fields[str(typed(key))] = typed(value);
	return fields;
}

/** The first `# heading` of a file's text after its frontmatter. */
const heading = (text: string) =>
	/^#[ \t]+(.+?)[ \t]*$/m.exec(split(text)?.[1] ?? "")?.[1] ?? "";

/** The text under a `## name` heading. */
function section(text: string, name: string): string {
	const lines = text.split(/\r?\n/);
	const from = lines.indexOf(`## ${name}`);
	if (from < 0) return "";
	const to = lines.findIndex((l, i) => i > from && /^##? /.test(l));
	return lines
		.slice(from + 1, to < 0 ? undefined : to)
		.join("\n")
		.trim();
}

/* ---------- tickets.toml ---------- */

interface Row extends Fields {
	id: Id;
}
const TABLES = ["initiative", "epic", "entry"] as const;
type Breakdown = Partial<Record<(typeof TABLES)[number], Row[]>>;

/**
 * Where a folder's `tickets.toml`, leaf files and child folders are: its
 * `tickets/`, or the folder itself for a backlog (tickets.py:195-207).
 */
function ticketsDir(tree: Tree, folder: string): string {
	const name = baseName(folder);
	const own = join(folder, `${name}.md`);
	if (!tree.text.has(own) && !tree.dirs.get(folder)?.has("tickets"))
		return folder;
	const beside =
		tree.text.has(join(folder, "tickets.toml")) ||
		tree.files.get(folder)?.some((file) => LEAF_NAME.test(file)) ||
		[...(tree.dirs.get(folder) ?? [])].some((dir) => CONTAINER_DIR.test(dir));
	if (beside)
		throw new Refused(
			own,
			`${name} uses the earlier layout, its tickets beside ${name}.md instead of in ${name}/tickets/; \`bmad migrate\` moves it`,
		);
	return join(folder, "tickets");
}

const LISTS = [
	"covers",
	"after",
	"references",
	"notes",
	"okrs",
	"invariants",
	"context",
];
const plural = (table: string) => (table === "entry" ? "entries" : `${table}s`);

/** What an entry waits for: a sibling's number, or a name in quotes (tickets.py:256-262). */
function entryAfter(row: Fields, id: Id, path: string): unknown[] {
	return list(row.after).map((ref) => {
		if (typeof ref === "bigint") return Number(ref);
		if (typeof ref === "string") return ref;
		throw new Refused(
			path,
			`entry ${brief(str(id))} \`after\` ${quoted(ref)} is not an id; write a sibling's id as a number and a dotted or named id in quotes, like "1.10"`,
		);
	});
}

/** What a listed epic or initiative waits for: tables that name a sibling (tickets.py:265-270). */
function containerAfter(row: Fields, table: string, path: string): void {
	const names = (after: unknown) =>
		isFields(after) &&
		(idOf(after[table]) !== undefined || typeof after[table] === "string");
	if (!list(row.after).every(names))
		throw new Refused(
			path,
			`an ${table}'s \`after\` takes tables: [{ ${table} = <id or slug>, needs = "..." }]`,
		);
}

/** One row of a table, checked as the tool checks it (tickets.py:249-270). */
function rowOf(row: Fields, table: string, path: string): Row {
	const notList = LISTS.find((key) => key in row && !Array.isArray(row[key]));
	if (notList) throw new Refused(path, `\`${notList}\` must be a list`);
	const id = idOf(row.id);
	if (id === undefined)
		throw new Refused(
			path,
			`every ${table} needs an \`id\`: a number, or letters and digits`,
		);
	if (table === "entry")
		return { ...row, id, after: entryAfter(row, id, path) };
	if (typeof row.slug !== "string" || !row.slug)
		throw new Refused(path, `${table} ${brief(str(id))} needs a \`slug\``);
	containerAfter(row, table, path);
	return { ...row, id };
}

/** A table's rows; two with one id or one folder are refused (tickets.py:327, 539-543, 1892). */
function rowsOf(value: unknown, table: string, path: string): Row[] {
	if (!Array.isArray(value) || !value.every(isFields))
		throw new Refused(path, `write \`[[${table}]]\` tables, one per ${table}`);
	const rows = value.map((row: Fields) => rowOf(row, table, path));
	const ids = new Set<Id>();
	const slugs = new Set<unknown>();
	for (const { id, slug } of rows) {
		const twice =
			(ids.has(id) && `id ${id}`) || (slugs.has(slug) && `slug ${slug}`);
		if (twice)
			throw new Refused(path, `two ${plural(table)} with ${brief(twice)}`);
		ids.add(id);
		if (table !== "entry") slugs.add(slug);
	}
	return rows;
}

/** A folder's `tickets.toml` as the tool takes it (tickets.py:229-271); none is `{}`. */
function breakdown(tree: Tree, folder: string): Breakdown {
	const path = join(ticketsDir(tree, folder), "tickets.toml");
	const text = tree.text.get(path);
	if (text === undefined) return {};
	const data = toml(text);
	if (!data) throw new Refused(path, "is not valid TOML");
	if ("next_id" in data && typeof data.next_id !== "bigint")
		throw new Refused(path, "`next_id` must be a whole number");
	const kinds = TABLES.filter((table) => table in data);
	if (kinds.length > 1)
		throw new Refused(
			path,
			`a breakdown holds one kind of table, not ${kinds.map((k) => `[[${k}]]`).join(" and ")}`,
		);
	const out: Breakdown = {};
	for (const table of kinds) out[table] = rowsOf(data[table], table, path);
	return out;
}

/* ---------- tickets ---------- */

interface Ticket {
	id?: Id;
	file?: string;
	/** The result file, or the `-plan.md` of 7.0 to 7.2, that sets the status. */
	plan?: string;
	type: string;
	title: string;
	status: string;
	tracker: string;
	description: string;
	verify: string;
	after: unknown[];
	/** The entry's `after`, which the tool still checks when a leaf file replaces it. */
	planned: unknown[];
	blockedAt: string;
	blockedReason: string;
}

interface Load {
	tree: Tree;
	/** What the tool notes and still reads. */
	problems: PlanProblem[];
	/** Top-level folders that a parent initiative lists as its children. */
	adopted: Set<string>;
}

const byId = (a: Id, b: Id) => {
	if (typeof a !== typeof b) return typeof a === "number" ? -1 : 1;
	return a < b ? -1 : a > b ? 1 : 0;
};

/** What a ticket has before any file says more. */
const BLANK = {
	title: "",
	status: "",
	tracker: "",
	description: "",
	verify: "",
	after: [],
	planned: [],
	blockedAt: "",
	blockedReason: "",
};

/** A row of `tickets.toml`, a ticket before it has a file (tickets.py:322-361). */
function entryTicket(entry: Row, path: string): Ticket {
	const type = str(entry.type);
	if (!LEAF_TYPES.includes(type))
		throw new Refused(
			path,
			`entry ${brief(str(entry.id))} type ${quoted(entry.type)} is not one of ${LEAF_TYPES.join(", ")}`,
		);
	return {
		...BLANK,
		id: entry.id,
		type,
		title: str(entry.title),
		description: str(entry.description),
		verify: str(entry.verify),
		after: list(entry.after),
	};
}

/** A leaf file's `after` (tickets.py:154-159, 428): a list, its whole numbers a sibling's id. */
function leafAfter(value: unknown, path: string): unknown[] {
	if (value !== undefined && value !== "" && !Array.isArray(value))
		throw new Refused(path, "after must be a list");
	return list(value).map((ref) =>
		typeof ref === "bigint" ? Number(ref) : ref,
	);
}

/** A leaf file, over the entry with its id when there is one (tickets.py:372-428). */
function leafTicket(
	path: string,
	text: string,
	fields: Fields,
	entry: Ticket = { ...BLANK, type: "" },
): Ticket {
	return {
		id: idOf(fields.id),
		file: baseName(path),
		type: str(fields.type),
		title: str(fields.title) || entry.title,
		status: oneOf(fields.status, LEAF_STATUSES, path, "status"),
		tracker: oneOf(fields.tracker_status, STATES, path, "tracker_status"),
		description: entry.description || section(text, "Description"),
		verify: entry.verify,
		// A leaf file's `after` replaces the entry's (tickets.py:428).
		after: leafAfter(fields.after, path),
		planned: entry.after,
		blockedAt: str(fields.blocked_at),
		blockedReason: str(fields.blocked_reason),
	};
}

/** A folder's `.md` files with their frontmatter (tickets.py:364-368). */
function markdownOf(tree: Tree, dir: string) {
	const names = (tree.files.get(dir) ?? []).filter((n) => n.endsWith(".md"));
	return names.map((name) => {
		const path = join(dir, name);
		const text = tree.text.get(path) ?? "";
		const fields = frontmatter(text, path);
		const open = Object.keys(fields).length === 0 && text.startsWith("---");
		if (open && LEAF_NAME.test(name))
			throw new Refused(path, "frontmatter does not close");
		return { path, text, fields };
	});
}

type Markdown = ReturnType<typeof markdownOf>[number];
const isLeaf = ({ fields }: Markdown) => LEAF_TYPES.includes(str(fields.type));

/**
 * Each leaf file joins the entry with its id. The files of no entry follow the
 * entries: by id, numbers first, then those with no id (tickets.py:372-430).
 */
function joinLeaves(leaves: Markdown[], listed: Map<Id, Ticket>): Ticket[] {
	const unlisted = new Map<Id, Ticket>();
	const stray: Ticket[] = [];
	for (const { path, text, fields } of leaves) {
		const id = idOf(fields.id);
		if (id === undefined) {
			stray.push(leafTicket(path, text, fields));
			continue;
		}
		const entry = listed.get(id);
		const first = (entry ?? unlisted.get(id))?.file;
		if (first)
			throw new Refused(
				path,
				`${first} and ${baseName(path)} share the id ${brief(str(id))}`,
			);
		(entry ? listed : unlisted).set(id, leafTicket(path, text, fields, entry));
	}
	const byTheirId = [...unlisted].sort(([a], [b]) => byId(a, b));
	return [...byTheirId.map(([, ticket]) => ticket), ...stray];
}

/** A folder's tickets in the tool's order, each with its status (tickets.py:315-433). */
function ticketsOf(
	{ tree, problems }: Load,
	dir: string,
	entries: Row[],
): Ticket[] {
	const breakdownPath = join(dir, "tickets.toml");
	const listed = new Map(
		entries.map((entry) => [entry.id, entryTicket(entry, breakdownPath)]),
	);
	const files = markdownOf(tree, dir);
	const others = joinLeaves(files.filter(isLeaf), listed);
	const tickets = [...listed.values(), ...others];
	// A plan names its ticket by id, or by its leaf file without `.md`.
	const named = new Map<unknown, Ticket>();
	for (const t of tickets) if (t.file) named.set(t.file.slice(0, -3), t);
	for (const t of tickets) if (t.id !== undefined) named.set(t.id, t);
	for (const file of files)
		if (!isLeaf(file) && "ticket" in file.fields)
			joinPlan(named, file.path, file.fields, problems);
	return tickets;
}

/** A result file sets the status of the one ticket it names (tickets.py:436-466). */
function joinPlan(
	tickets: Map<unknown, Ticket>,
	path: string,
	fields: Fields,
	problems: PlanProblem[],
): void {
	const name = baseName(path);
	const named = idOf(fields.ticket) ?? fields.ticket;
	const ticket = tickets.get(named);
	if (!ticket) {
		problems.push({
			path,
			message: `ticket ${quoted(named)} names no entry or leaf file in its folder; skipped`,
			notice: true,
		});
		return;
	}
	if (ticket.plan)
		throw new Refused(
			path,
			`${ticket.plan} and ${name} are both plans for ticket ${quoted(named)}`,
		);
	ticket.plan = name;
	ticket.status = str(fields.status);
	ticket.blockedAt = str(fields.blocked_at);
	ticket.blockedReason = str(fields.blocked_reason);
	if (ticket.status === "" || LEAF_STATUSES.includes(ticket.status)) return;
	const unknown = quoted(ticket.status);
	problems.push({
		path,
		message: `status ${unknown} is not one of ${LEAF_STATUSES.join(", ")}; the ticket reads as blocked until the plan is fixed`,
		notice: true,
	});
	ticket.blockedReason = `${name} has an unknown status ${unknown}`;
	ticket.status = "blocked";
}

/**
 * The tracker's state wins, then the result file's status, then the leaf
 * file's (tickets.py:411, 465). An entry with no file at all is planned; a
 * ticket with a file and no status is in the backlog (tickets.py:64-74, 337).
 */
const statusOf = ({ tracker, status, file, plan }: Ticket) =>
	tracker || status || (file || plan ? "backlog" : "planned");

interface Step {
	ticket: Ticket;
	next: number;
}

/** The next sibling a walk along `after` has not walked to its end, from where it stands. */
function ahead(
	at: Step,
	siblings: Map<unknown, Ticket>,
	done: Set<Ticket>,
): Ticket | undefined {
	while (at.next < at.ticket.after.length) {
		const ref = at.ticket.after[at.next++];
		const to = typeof ref === "number" ? siblings.get(ref) : undefined;
		if (to && !done.has(to)) return to;
	}
	return undefined;
}

/** A walk along `after` that comes back on itself, if one does (tickets.py:655-676); no call per ticket, so a long chain is walked too. */
function ringIn(
	tickets: Ticket[],
	siblings: Map<unknown, Ticket>,
): Ticket[] | undefined {
	const done = new Set<Ticket>();
	const on = new Set<Ticket>();
	for (const start of tickets) {
		if (done.has(start)) continue;
		const path: Step[] = [{ ticket: start, next: 0 }];
		on.add(start);
		while (path.length > 0) {
			const at = path[path.length - 1];
			const to = ahead(at, siblings, done);
			if (to && on.has(to)) return [...path.map((p) => p.ticket), to];
			if (to) {
				on.add(to);
				path.push({ ticket: to, next: 0 });
			} else {
				done.add(at.ticket);
				path.pop();
			}
		}
	}
	return undefined;
}

/**
 * A bare number in `after` is always a sibling's id (tickets.py:583-590): one
 * that names no sibling, or a ring of them, the tool refuses.
 */
function checkAfter(tickets: Ticket[], dir: string, epic: string): void {
	const siblings = new Map<unknown, Ticket>(tickets.map((t) => [t.id, t]));
	const pathOf = (t: Ticket) => join(dir, t.file ?? "tickets.toml");
	for (const t of tickets)
		for (const ref of [...t.after, ...t.planned])
			if (typeof ref === "number" && !siblings.has(ref))
				throw new Refused(
					pathOf(t),
					`${t.file ? "" : `entry ${brief(str(t.id))}: `}after ${ref} names no entry in ${epic}`,
				);
	const ring = ringIn(tickets, siblings);
	if (!ring) return;
	const names = ring.map((t) => `${epic}/${brief(str(t.id ?? t.file))}`);
	// The tool names every ticket of the walk; a long one is cut in the middle.
	const shown =
		names.length > 8
			? [...names.slice(0, 4), `… ${names.length - 7} more`, ...names.slice(-3)]
			: names;
	throw new Refused(
		pathOf(ring[ring.length - 1]),
		`cycle through ${shown.join(" -> ")}`,
	);
}

/** The tool's short name for a ticket: `<epic id>.<id>` in a listed epic (tickets.py:826-832). */
const refOf = (id?: Id, epic?: Id) =>
	id === undefined ? "" : epic === undefined ? `${id}` : `${epic}.${id}`;

function blockedLine({ status, blockedAt, blockedReason }: Ticket) {
	if (!blockedAt && status !== "blocked") return "";
	const since = blockedAt && ` since ${blockedAt}`;
	return `Blocked${since}${blockedReason && `: ${blockedReason}`}`;
}

/** Under a card's title: its kind and short name, what it is, its check, what it waits for. */
function notesOf(
	ticket: Ticket,
	ref: string,
	titles: Map<unknown, string>,
): string {
	const { type, description, verify, after } = ticket;
	// A bare number is a sibling; any other reference is shown as written.
	const shown = after.map(
		(a) => (typeof a === "number" && titles.get(a)) || str(a),
	);
	const lines = [
		`${type[0].toUpperCase()}${type.slice(1)} ${ref}`.trim(),
		description,
		verify && `Verify: ${verify}`,
		shown.length > 0 && `Depends on: ${shown.join(", ")}`,
		blockedLine(ticket),
	];
	return lines.filter(Boolean).join("\n\n");
}

/** A folder's tickets as cards; `epic` is the id its initiative lists the folder under. */
function ticketNodes(
	load: Load,
	folder: string,
	entries: Row[],
	epic?: Id,
): PlanNode[] {
	const dir = ticketsDir(load.tree, folder);
	const tickets = ticketsOf(load, dir, entries);
	checkAfter(tickets, dir, baseName(folder));
	const titles = new Map<unknown, string>(tickets.map((t) => [t.id, t.title]));
	return tickets.map((ticket) => {
		const { id, type, file } = ticket;
		const ref = refOf(id, epic);
		return {
			title: ticket.title || file || `${type} ${id}`,
			status: statusOf(ticket),
			type: "plan",
			notes: notesOf(ticket, ref, titles),
			// The tool's own key for a ticket (tickets.py:548).
			stableKey: `${baseName(folder)}/${id ?? file}`,
			...(ref ? { key: ref } : {}),
			source: join(dir, file ?? "tickets.toml"),
		};
	});
}

/* ---------- containers ---------- */

type Table = "epic" | "initiative";
/** What a parent's table says of a child: its title, its description and what it waits for. */
interface Told {
	title: string;
	notes: string;
}

/** The titles of a table's rows, by id and by slug: either names a sibling (tickets.py:1916-1918). */
const titlesOf = (rows: Row[]) =>
	new Map<unknown, string>(
		rows.flatMap((r) => [
			[r.slug, str(r.title)],
			[r.id, str(r.title)],
		]),
	);

function told(row: Row, table: Table, titles: Map<unknown, string>): Told {
	const waits = list(row.after)
		.filter(isFields)
		.map((after) => {
			const named = idOf(after[table]) ?? after[table];
			const needs = after.needs ? ` (${str(after.needs)})` : "";
			return `${titles.get(named) || str(named)}${needs}`;
		});
	const notes = [
		str(row.description),
		waits.length > 0 && `Depends on: ${waits.join(", ")}`,
	];
	return { title: str(row.title), notes: notes.filter(Boolean).join("\n\n") };
}

/** A child its parent's table lists before it has a folder (tickets.py:1919-1925, 2071-2085). */
const listedOnly = (row: Row, dir: string, { title, notes }: Told) => ({
	title: title || str(row.slug),
	status: "planned",
	type: "phase",
	notes,
	stableKey: str(row.slug),
	source: join(dir, "tickets.toml"),
});

/** A container's card from its own file (tickets.py:286-306), and its kind. */
function cardOf(
	tree: Tree,
	folder: string,
	parent: Told = { title: "", notes: "" },
): { kind: string; node: PlanNode } {
	const name = baseName(folder);
	const path = join(folder, `${name}.md`);
	const text = tree.text.get(path);
	if (text === undefined) throw new Refused(path, `${name}: no ${name}.md`);
	const fields = frontmatter(text, path);
	const kind = str(fields.type);
	if (!CONTAINER_TYPES.includes(kind))
		throw new Refused(
			path,
			`type ${quoted(fields.type)} is not one of ${CONTAINER_TYPES.join(", ")}`,
		);
	const node: PlanNode = {
		title: str(fields.title) || parent.title || heading(text) || name,
		// The tool derives no status for a container; an unnamed one follows its cards.
		status: oneOf(fields.status, CONTAINER_STATUSES, path, "status"),
		type: kind === "program" ? "milestone" : "phase",
		stableKey: name,
		source: path,
	};
	if (parent.notes) node.notes = parent.notes;
	return { kind, node };
}

/** Does the tool take this folder for a container (tickets.py:469-492)? */
const holdsPlan = (tree: Tree, folder: string) =>
	tree.text.has(join(folder, `${baseName(folder)}.md`)) ||
	tree.text.has(join(ticketsDir(tree, folder), "tickets.toml"));

function epicNode(load: Load, folder: string, id?: Id, parent?: Told) {
	const { node } = cardOf(load.tree, folder, parent);
	const { entry = [] } = breakdown(load.tree, folder);
	node.children = ticketNodes(load, folder, entry, id);
	node.status ||= derived(node.children);
	return node;
}

/** The epics a folder lists, in that order, then those it only holds, by name (tickets.py:533-535, 2071). */
function epicNodes(load: Load, folder: string, listed: Row[]): PlanNode[] {
	const { tree } = load;
	const dir = ticketsDir(tree, folder);
	const held = [...(tree.dirs.get(dir) ?? [])]
		.filter((d) => d.startsWith("epic-") && holdsPlan(tree, join(dir, d)))
		.sort();
	const here = new Set(held);
	const titles = titlesOf(listed);
	const slugs = new Set(listed.map((row) => str(row.slug)));
	return [
		...listed.map((row) => {
			const parent = told(row, "epic", titles);
			return here.has(str(row.slug))
				? epicNode(load, join(dir, str(row.slug)), row.id, parent)
				: listedOnly(row, dir, parent);
		}),
		...held
			.filter((d) => !slugs.has(d))
			.map((d) => epicNode(load, join(dir, d))),
	];
}

/**
 * The initiatives of a program or parent initiative: those its table lists,
 * then those it only holds (tickets.py:1871-1946). A top-level parent may keep
 * a child beside itself instead of in its `tickets/`.
 */
function initiativeNodes(
	load: Load,
	folder: string,
	listed: Row[],
	program: boolean,
	above: string[],
): PlanNode[] {
	const { tree } = load;
	const dir = ticketsDir(tree, folder);
	const beside = parentOf(folder).slice(0, -1);
	const siblings = !program && baseName(beside) !== "tickets";
	const titles = titlesOf(listed);
	const slugs = new Set(listed.map((row) => str(row.slug)));
	const cards = listed.map((row) => {
		const slug = str(row.slug);
		const parent = told(row, "initiative", titles);
		const inside = tree.dirs.get(dir)?.has(slug) || !siblings;
		const child = join(inside ? dir : beside, slug);
		if (!holdsPlan(tree, child)) return listedOnly(row, dir, parent);
		if (!inside) load.adopted.add(child);
		return containerNode(load, child, above, parent);
	});
	const held = [...(tree.dirs.get(dir) ?? [])]
		.filter((d) => d.startsWith("initiative-") && !slugs.has(d))
		.filter((d) => holdsPlan(tree, join(dir, d)))
		.sort();
	return [
		...cards,
		...held.map((d) => containerNode(load, join(dir, d), above)),
	];
}

/** What a container holds: a program initiatives, an initiative initiatives or epics, then its own tickets. */
function childrenOf(
	load: Load,
	folder: string,
	program: boolean,
	above: string[],
): PlanNode[] {
	const rows = breakdown(load.tree, folder);
	const { initiative, epic = [], entry = [] } = rows;
	if (program && (rows.epic || rows.entry))
		throw new Refused(
			join(ticketsDir(load.tree, folder), "tickets.toml"),
			"a program holds initiatives, not epics or entries",
		);
	if (program || initiative)
		return initiativeNodes(load, folder, initiative ?? [], program, above);
	return [
		...epicNodes(load, folder, epic),
		...ticketNodes(load, folder, entry),
	];
}

/** A program, an initiative or a standalone epic, with all it holds (tickets.py:502-563). */
function containerNode(
	load: Load,
	folder: string,
	above: string[] = [],
	parent?: Told,
): PlanNode {
	const { kind, node } = cardOf(load.tree, folder, parent);
	if (above.includes(folder))
		throw new Refused(
			str(node.source),
			`${baseName(folder)}: cycle in nested initiatives`,
		);
	const inside = [...above, folder];
	node.children = childrenOf(load, folder, kind === "program", inside);
	node.status ||= derived(node.children);
	return node;
}

/* ---------- the plan root ---------- */

/**
 * `core.output_folder` of one project, a later config file winning; with none
 * the plan is in the project's own folder (tickets.py:1449-1460).
 */
function outputFolder(tree: Tree, project: string): string {
	let output = "";
	for (const name of ["config", "custom/config", "custom/config.user"]) {
		const path = join(project, `_bmad/${name}.toml`);
		const text = tree.text.get(path);
		if (text === undefined) continue;
		const data = toml(text);
		if (!data) throw new Refused(path, "is not valid TOML");
		const { core } = data;
		if (isFields(core) && typeof core.output_folder === "string")
			output = core.output_folder;
	}
	return output;
}

/** How a platform compares paths: `node:path`, or its `win32` or `posix`. */
interface PathRules {
	isAbsolute: typeof isAbsolute;
	relative: typeof relative;
}

const PLATFORM: PathRules = { isAbsolute, relative };

/**
 * An absolute folder as a path from `root`, compared as the platform compares
 * paths; none when it is not in `root`.
 */
export function within(
	root: string,
	folder: string,
	os: PathRules = PLATFORM,
): string | undefined {
	const to = os.relative(root, folder);
	if (os.isAbsolute(to) || /^\.\.([\\/]|$)/.test(to)) return undefined;
	return to
		.split(/[\\/]+/)
		.filter(Boolean)
		.join("/");
}

/**
 * A folder as the paths read spell it. Where the platform takes `Plans` and
 * `plans` for one folder, as Windows does, a config may name a folder in
 * another case than discovery found it in, and the tool opens it all the same.
 */
export function spelled(
	folder: string,
	dirs: Map<string, Set<string>>,
	os: PathRules = PLATFORM,
): string {
	if (os.relative("A", "a") !== "") return folder;
	let at = "";
	for (const part of folder.split("/").filter(Boolean)) {
		const names = dirs.get(at);
		const found =
			names?.has(part) === false &&
			[...names].find((name) => os.relative(name, part) === "");
		at = join(at, found || part);
	}
	return at;
}

/** A folder named from a project's own, `.` and `..` followed; none where it leads out of the files read. */
function walked(project: string, folder: string): string | undefined {
	const parts = project.split("/").filter(Boolean);
	for (const part of folder.split(/[\\/]+/)) {
		if (part === ".." && parts.pop() === undefined) return undefined;
		if (part && part !== "." && part !== "..") parts.push(part);
	}
	return parts.join("/");
}

/**
 * A project's plan folder among the files read; none where `output_folder`
 * leads out of them. The tool takes an absolute one as it stands
 * (tickets.py:1457-1458), which can be placed only when `root` says where the
 * files read are.
 */
function planRoot(
	project: string,
	output: string,
	root: string | undefined,
	os: PathRules,
): string | undefined {
	const inside = output.replace(/^\{project-root\}[\\/]*/, "");
	if (inside !== output || !/^([\\/]|[A-Za-z]:)/.test(output))
		return walked(project, inside);
	return root !== undefined && os.isAbsolute(output)
		? within(root, output, os)
		: undefined;
}

/** What went wrong reading `path`: the tool's reason where it refuses, else the error, cut short. */
const problemOf = (err: unknown, path: string): PlanProblem =>
	err instanceof Refused
		? { path: err.path, message: err.message }
		: { path, message: `could not be read: ${brief(String(err))}` };

/** The folders that hold a `_bmad/` with a config file. */
function projectsOf(tree: Tree): Set<string> {
	const projects = new Set<string>();
	for (const file of tree.text.keys()) {
		const config = CONFIG_FILE.exec(file);
		if (config) projects.add(file.slice(0, config.index));
	}
	return projects;
}

/** Where the files read are, and how their platform compares paths. */
interface Place {
	root?: string;
	os: PathRules;
}

/** The plan folder that each `_bmad/` found names, spelled as the paths read spell it. */
function namedRoots(
	tree: Tree,
	problems: PlanProblem[],
	{ root, os }: Place,
): Set<string> {
	const roots = new Set<string>();
	for (const project of projectsOf(tree)) {
		try {
			const output = outputFolder(tree, project);
			const named = planRoot(project, output, root, os);
			if (named !== undefined) roots.add(spelled(named, tree.dirs, os));
		} catch (err) {
			problems.push(problemOf(err, join(project, "_bmad/config.toml")));
		}
	}
	return roots;
}

/**
 * The plan folders the configs name, then each `_bmad-output` of a folder
 * with no config file: the installer's folder, so a project's plan where
 * nothing names another.
 */
function planRoots(
	tree: Tree,
	problems: PlanProblem[],
	place: Place,
): string[] {
	const roots = namedRoots(tree, problems, place);
	const projects = projectsOf(tree);
	for (const [folder, dirs] of tree.dirs) {
		const output = join(folder, "_bmad-output");
		const unnamed = dirs.has("_bmad-output") && !projects.has(folder);
		if (unnamed && !NOT_LIVE.test(`${output}/`)) roots.add(output);
	}
	return [...roots];
}

/** A ticket tree's `.md` files as they lie under its plan root (tickets.py:195-207, 502-563). */
const UNDER_ROOT =
	/^(?:(?:(?:program|initiative|epic)-[^/]+\/tickets\/)*((?:program|initiative|epic)-[^/]+)\/(?:\1(?:-[^/]+)?|tickets\/[^/]+)|backlog\/[^/]+)\.md$/;

/**
 * The files of a tree in the folder a project's config names, which their
 * names do not tell: another reader's name for one must not take it out of the tree.
 */
function claims(files: PlanFile[], place: Place): string[] {
	if (!files.some((file) => CONFIG_FILE.test(file.path))) return [];
	const named = namedRoots(indexOf(files), [], place);
	const roots = [...named].map((dir) => (dir ? `${dir}/` : ""));
	const inTree = (file: string) =>
		roots.some(
			(dir) => file.startsWith(dir) && UNDER_ROOT.test(file.slice(dir.length)),
		);
	return files
		.map((file) => file.path)
		.filter((file) => !COPIES.test(file) && inTree(file));
}

interface Attempt {
	folder: string;
	nodes: PlanNode[];
	problems: PlanProblem[];
}

/** A top-level folder's cards; where the tool refuses it or it cannot be read, the reason and no card. */
function attempt(
	tree: Tree,
	folder: string,
	adopted: Set<string>,
	cards: (load: Load) => PlanNode[],
): Attempt {
	const load: Load = { tree, problems: [], adopted };
	try {
		return { folder, nodes: cards(load), problems: load.problems };
	} catch (err) {
		const own = join(folder, `${baseName(folder)}.md`);
		const path = tree.text.has(own) ? own : join(folder, "tickets.toml");
		return { folder, nodes: [], problems: [problemOf(err, path)] };
	}
}

/** Every top-level container of a plan root, by name, then its backlog (tickets.py:1463-1471, 1513-1514). */
function rootNodes(
	tree: Tree,
	root: string,
	problems: PlanProblem[],
): PlanNode[] {
	const adopted = new Set<string>();
	const tops = [...(tree.dirs.get(root) ?? [])]
		.filter((name) => CONTAINER_DIR.test(name))
		.filter((name) => tree.text.has(join(root, name, `${name}.md`)))
		.sort()
		.map((name) =>
			attempt(tree, join(root, name), adopted, (load) => [
				containerNode(load, join(root, name)),
			]),
		);
	const backlog = join(root, "backlog");
	tops.push(
		attempt(tree, backlog, adopted, (load) => {
			const { entry = [] } = breakdown(tree, backlog);
			const children = ticketNodes(load, backlog, entry);
			const group = { title: "Backlog", type: "phase", stableKey: "backlog" };
			const source = join(backlog, "tickets.toml");
			return children.length > 0
				? [{ ...group, status: derived(children), source, children }]
				: [];
		}),
	);
	const shown = tops.filter((top) => !adopted.has(top.folder));
	problems.push(...shown.flatMap((top) => top.problems));
	return shown.flatMap((top) => top.nodes);
}

const V6_ONLY =
	"is a BMad 6 plan file. RoadRaven reads the ticket tree of BMad 7: run `bmad migrate` in BMad to convert this plan.";

function read(files: PlanFile[], place: Place): PlanResult {
	const tree = indexOf(files);
	const problems: PlanProblem[] = [];
	const nodes = planRoots(tree, problems, place).flatMap((dir) =>
		rootNodes(tree, dir, problems),
	);
	const v6 = files.find((file) => V6_FILE.test(file.path));
	if (v6 && nodes.length === 0 && problems.length === 0)
		problems.push({ path: v6.path, message: V6_ONLY, notice: true });
	return { nodes, statuses: STATUSES, problems };
}

/** The reader under a platform's path rules: the tests give it Windows' on any machine. */
export const bmadReaderOn = (os: PathRules): PlanReader => ({
	format: "bmad",
	label: "BMAD",
	matches,
	claims: (files, root) => claims(files, { root, os }),
	read: (files, root) => read(files, { root, os }),
});

export const bmadReader = bmadReaderOn(PLATFORM);
