/**
 * BMad Method 7's ticket tree, checked against 7.3.0: container files,
 * `tickets/tickets.toml`, leaf files and result files under the plan root.
 * A rule that copies the tool names its lines in the tool's `tickets.py`.
 */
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
/** The backlog has no folder of its own kind: the tool's file names tell it apart. */
const BACKLOG_FILE =
	/(^|\/)(_bmad-output\/backlog\/[^/]+\.md|backlog\/(tickets\.toml|(story|spike|bug)-[^/]+\.md))$/;
const CONFIG_FILE =
	/(^|\/)_bmad\/(config|custom\/config|custom\/config\.user)\.toml$/;
/** What BMad 6 kept its plan in (the tool's migration-1.toml:12). */
const V6_FILE = /(^|\/)(sprint-status\.ya?ml|planning-artifacts\/epics\.md)$/;
/** The migration's backup and archives hold no live plan (migration-1.toml:23, 154). */
const NOT_LIVE = /(^|\/)(\.v6-v7-migration-backup-[^/]*|archive-v6|archive)\//;

const matches = (path: string) =>
	TREE_FILE.test(path) ||
	BACKLOG_FILE.test(path) ||
	((CONFIG_FILE.test(path) || V6_FILE.test(path)) && !NOT_LIVE.test(path));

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
		tree.files.set(dir, [...(tree.files.get(dir) ?? []), name].sort());
	}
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
/** A value as the tool's messages write it. */
const quoted = (value: unknown) =>
	typeof value === "string" ? `'${value}'` : str(value) || "None";

/** An id as the tool compares it (tickets.py:274-283): a digits-only text is the number. */
function idOf(value: unknown): Id | undefined {
	if (typeof value === "number") return value;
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

function toml(text: string): Fields | undefined {
	try {
		return parseToml(text);
	} catch {
		return undefined;
	}
}

/** The tool's typing (frontmatter.py:28-37): null, true, false and whole numbers; all else is text. */
function typed(node: unknown): unknown {
	if (isSeq(node)) return node.items.map(typed);
	if (!isScalar(node) || typeof node.value !== "string") return "";
	const { value } = node;
	if (node.type !== "PLAIN") return value;
	if (/^(~|null|Null|NULL|)$/.test(value)) return "";
	if (value === "true" || value === "false") return value === "true";
	return /^-?(0|[1-9][0-9]*)$/.test(value) ? Number(value) : value;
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

function rowsOf(value: unknown, table: string, path: string): Row[] {
	if (!Array.isArray(value) || !value.every(isFields))
		throw new Refused(path, `write \`[[${table}]]\` tables, one per ${table}`);
	const seen = new Set<Id>();
	return value.map((row: Fields) => {
		const id = idOf(row.id);
		if (id === undefined)
			throw new Refused(
				path,
				`every ${table} needs an \`id\`: a number, or letters and digits`,
			);
		if (seen.has(id))
			throw new Refused(
				path,
				`two ${table === "entry" ? "entries" : `${table}s`} with id ${id}`,
			);
		seen.add(id);
		if (table !== "entry" && (typeof row.slug !== "string" || !row.slug))
			throw new Refused(path, `${table} ${id} needs a \`slug\``);
		return { ...row, id };
	});
}

/** A folder's `tickets.toml` as the tool takes it (tickets.py:229-271); none is `{}`. */
function breakdown(tree: Tree, folder: string): Breakdown {
	const path = join(ticketsDir(tree, folder), "tickets.toml");
	const text = tree.text.get(path);
	if (text === undefined) return {};
	const data = toml(text);
	if (!data) throw new Refused(path, "is not valid TOML");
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
			`entry ${entry.id} type ${quoted(entry.type)} is not one of ${LEAF_TYPES.join(", ")}`,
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
		after: list(fields.after),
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
				`${first} and ${baseName(path)} share the id ${id}`,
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
	for (const file of files)
		if (!isLeaf(file) && "ticket" in file.fields)
			joinPlan(tickets, file.path, file.fields, problems);
	return tickets;
}

/** A result file sets the status of the one ticket it names (tickets.py:436-466). */
function joinPlan(
	tickets: Ticket[],
	path: string,
	fields: Fields,
	problems: PlanProblem[],
): void {
	const name = baseName(path);
	const named = idOf(fields.ticket) ?? fields.ticket;
	const ticket =
		tickets.find((t) => t.id !== undefined && t.id === named) ??
		tickets.find((t) => named !== "" && t.file === `${str(named)}.md`);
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
	problems.push({
		path,
		message: `status '${ticket.status}' is not one of ${LEAF_STATUSES.join(", ")}; the ticket reads as blocked until the plan is fixed`,
		notice: true,
	});
	ticket.blockedReason = `${name} has an unknown status '${ticket.status}'`;
	ticket.status = "blocked";
}

/**
 * The tracker's state wins, then the result file's status, then the leaf
 * file's (tickets.py:411, 465). An entry with no file at all is planned; a
 * ticket with a file and no status is in the backlog (tickets.py:64-74, 337).
 */
const statusOf = ({ tracker, status, file, plan }: Ticket) =>
	tracker || status || (file || plan ? "backlog" : "planned");

/**
 * A bare number in `after` is always a sibling's id (tickets.py:583-590): one
 * that names no sibling, or a ring of them, the tool refuses (655-676).
 */
function checkAfter(tickets: Ticket[], dir: string, epic: string): void {
	const siblings = new Map(tickets.map((t) => [t.id, t]));
	const pathOf = (t: Ticket) => join(dir, t.file ?? "tickets.toml");
	for (const t of tickets)
		for (const ref of [...t.after, ...t.planned])
			if (typeof ref === "number" && !siblings.has(ref))
				throw new Refused(
					pathOf(t),
					`${t.file ? "" : `entry ${t.id}: `}after ${ref} names no entry in ${epic}`,
				);
	const closed = new Map<Ticket, boolean>();
	const visit = (t: Ticket, path: Ticket[]) => {
		if (closed.get(t)) return;
		const ring = [...path, t].map((on) => `${epic}/${on.id ?? on.file}`);
		if (closed.has(t))
			throw new Refused(pathOf(t), `cycle through ${ring.join(" -> ")}`);
		closed.set(t, false);
		for (const ref of t.after) {
			const next = typeof ref === "number" && siblings.get(ref);
			if (next) visit(next, [...path, t]);
		}
		closed.set(t, true);
	};
	for (const t of tickets) visit(t, []);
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
function notesOf(ticket: Ticket, ref: string, siblings: Ticket[]): string {
	const { type, description, verify, after } = ticket;
	// A bare number is a sibling; any other reference is shown as written.
	const waits = after.map(
		(a) => siblings.find((t) => t.id === a && typeof a === "number")?.title,
	);
	const shown = waits.map((title, i) => title || str(after[i]));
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
	return tickets.map((ticket) => {
		const { id, type, file } = ticket;
		const ref = refOf(id, epic);
		return {
			title: ticket.title || file || `${type} ${id}`,
			status: statusOf(ticket),
			type: "plan",
			notes: notesOf(ticket, ref, tickets),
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

function told(row: Row, table: Table, rows: Row[]): Told {
	const waits = list(row.after)
		.filter(isFields)
		.map((after) => {
			// An id or a slug names the sibling (tickets.py:1916-1918).
			const named = rows.find(
				(r) => r.id === idOf(after[table]) || r.slug === after[table],
			);
			const needs = after.needs ? ` (${str(after.needs)})` : "";
			return `${str(named?.title) || str(after[table])}${needs}`;
		});
	const notes = [
		str(row.description),
		waits.length > 0 && `Depends on: ${waits.join(", ")}`,
	];
	return { title: str(row.title), notes: notes.filter(Boolean).join("\n\n") };
}

/** A child its parent's table lists before it has a folder (tickets.py:1919-1925, 2071-2085). */
const listedOnly = (row: Row, table: Table, dir: string, rows: Row[]) => {
	const { title, notes } = told(row, table, rows);
	return {
		title: title || str(row.slug),
		status: "planned",
		type: "phase",
		notes,
		stableKey: str(row.slug),
		source: join(dir, "tickets.toml"),
	};
};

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

function epicNode(load: Load, folder: string, row?: Row, rows: Row[] = []) {
	const { node } = cardOf(load.tree, folder, row && told(row, "epic", rows));
	const { entry = [] } = breakdown(load.tree, folder);
	node.children = ticketNodes(load, folder, entry, row?.id);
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
	const slugs = listed.map((row) => str(row.slug));
	return [
		...listed.map((row, i) =>
			held.includes(slugs[i])
				? epicNode(load, join(dir, slugs[i]), row, listed)
				: listedOnly(row, "epic", dir, listed),
		),
		...held
			.filter((d) => !slugs.includes(d))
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
	const slugs = listed.map((row) => str(row.slug));
	const cards = listed.map((row, i) => {
		const inside = tree.dirs.get(dir)?.has(slugs[i]) || !siblings;
		const child = join(inside ? dir : beside, slugs[i]);
		if (!holdsPlan(tree, child))
			return listedOnly(row, "initiative", dir, listed);
		if (!inside) load.adopted.add(child);
		return containerNode(load, child, above, told(row, "initiative", listed));
	});
	const held = [...(tree.dirs.get(dir) ?? [])]
		.filter((d) => d.startsWith("initiative-") && !slugs.includes(d))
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

/** `core.output_folder` of one project, a later config file winning (tickets.py:1451-1460). */
function outputFolder(tree: Tree, project: string): string {
	// What the installer writes, where no config file says.
	let output = "_bmad-output";
	for (const name of ["config", "custom/config", "custom/config.user"]) {
		const text = tree.text.get(join(project, `_bmad/${name}.toml`)) ?? "";
		const core = toml(text)?.core;
		if (isFields(core) && typeof core.output_folder === "string")
			output = core.output_folder;
	}
	return output;
}

/**
 * The plan folder of each `_bmad/` found; `_bmad-output` where there is no
 * config file at all. A folder outside the project cannot be read from here.
 */
function planRoots(tree: Tree): string[] {
	const projects = [...tree.text.keys()].flatMap((path) => {
		const config = CONFIG_FILE.exec(path);
		return config ? [path.slice(0, config.index)] : [];
	});
	if (projects.length === 0) return ["_bmad-output"];
	const roots = projects.flatMap((project) => {
		const output = outputFolder(tree, project);
		const inside = output.replace(/^\{project-root\}[\\/]*/, "");
		if (inside === output && /^([\\/]|[A-Za-z]:)/.test(output)) return [];
		const parts = inside.split(/[\\/]+/).filter((part) => part !== ".");
		return [join(project, ...parts)];
	});
	return [...new Set(roots)];
}

interface Attempt {
	folder: string;
	nodes: PlanNode[];
	problems: PlanProblem[];
}

/** A top-level folder's cards; where the tool refuses it, its reason and no card. */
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
		if (!(err instanceof Refused)) throw err;
		const problem = { path: err.path, message: err.message };
		return { folder, nodes: [], problems: [problem] };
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

function read(files: PlanFile[]): PlanResult {
	const tree = indexOf(files);
	const problems: PlanProblem[] = [];
	const nodes = planRoots(tree).flatMap((root) =>
		rootNodes(tree, root, problems),
	);
	const v6 = files.find((file) => V6_FILE.test(file.path));
	if (v6 && nodes.length === 0 && problems.length === 0)
		problems.push({ path: v6.path, message: V6_ONLY, notice: true });
	return { nodes, statuses: STATUSES, problems };
}

export const bmadReader: PlanReader = {
	format: "bmad",
	label: "BMAD",
	matches,
	read,
};
