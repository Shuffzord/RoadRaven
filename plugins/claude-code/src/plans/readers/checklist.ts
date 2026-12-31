/**
 * Plain markdown checklists (TODO.md, TASKS.md, PLAN.md, ROADMAP.md, ...):
 * file > headings > nested checkbox items. Claimed last, so a planning tool's
 * own files never reach this reader.
 */
import type { PlanFile, PlanNode, PlanReader, PlanStatus } from "../types";

const DONE: PlanStatus = { id: "done", label: "Done", category: "done" };
const OPEN: PlanStatus = {
	id: "not-started",
	label: "Not Started",
	category: "open",
};
const ACTIVE: PlanStatus = {
	id: "in-progress",
	label: "In Progress",
	category: "active",
};
const BLOCKED: PlanStatus = {
	id: "blocked",
	label: "Blocked",
	category: "waiting",
};
const DEFERRED: PlanStatus = {
	id: "deferred",
	label: "Deferred",
	category: "waiting",
};
const SKIPPED: PlanStatus = {
	id: "cancelled",
	label: "Cancelled",
	category: "done",
};
const STATUSES = [OPEN, ACTIVE, BLOCKED, DEFERRED, SKIPPED, DONE];

const NAME =
	/^(.*[-_. ])?(todos?|tasks?|plans?|roadmap|checklist|backlog|milestones)([-_. ].*)?\.(md|markdown)$/i;
/** Named outright: a plan even before it has a checkbox. */
const PLAIN_NAME =
	/(^|\/)(todos?|tasks?|plan|roadmap|checklist|backlog|milestones)\.(md|markdown)$/i;
const PLAN_DIR =
	/(^|\/)(plans|todos?)\/(?!(readme|index)\.)[^/]+\.(md|markdown)$/i;
/** Templates, tool source and other tools' own folders are not anyone's plan. */
const EXCLUDED =
	/(^|\/)(node_modules|vendor|templates?|examples?|fixtures|testdata|commands|skills|agents|prompts|issue_template|\.specify|\.bmad[^/]*|bmad-core|\.planning|\.taskmaster)\/|template[^/]*$|(^|\/)pull_request[^/]*$/i;

const matches = (path: string) =>
	!EXCLUDED.test(path) &&
	(NAME.test(path.slice(path.lastIndexOf("/") + 1)) || PLAN_DIR.test(path));

/** Marks whose meaning is common enough to read without a legend. */
const MARKS: Record<string, PlanStatus> = {
	" ": OPEN,
	x: DONE,
	X: DONE,
	"✓": DONE,
	"✔": DONE,
	"✅": DONE,
	"/": ACTIVE,
	"~": ACTIVE,
	"-": ACTIVE,
	">": DEFERRED,
	"!": OPEN,
	"?": OPEN,
	"*": OPEN,
	".": ACTIVE,
};

const LEGEND_WORDS: [RegExp, PlanStatus][] = [
	[/^(cancel|skip|won'?t|n\/a|not applicable|dropped|removed)/i, SKIPPED],
	[/^(defer|postpone|later|moved)/i, DEFERRED],
	[/^(block|waiting|on hold)/i, BLOCKED],
	[/^(in[ -]progress|partial|started|doing|wip|active)/i, ACTIVE],
	[/^(done|complete)/i, DONE],
];

/** A file that explains its marks ("[-] skipped") is taken at its word. */
function legend(text: string): Record<string, PlanStatus> {
	const marks = { ...MARKS };
	for (const m of text.matchAll(
		/\[([~\-/>!?*.])\]`?\*{0,2}\s*[=:–—-]?\s*\*{0,2}([a-z' /]+)/gi,
	)) {
		const found = LEGEND_WORDS.find(([word]) => word.test(m[2].trim()));
		// Only short explanations count: "[-] Skipped", not a task's own text.
		if (found && m[2].trim().split(/\s+/).length <= 3) marks[m[1]] = found[1];
	}
	return marks;
}

const EMOJI: [RegExp, PlanStatus][] = [
	[/✅|✔️?|☑️?/u, DONE],
	[/🚧|🔄|⏳|🟡/u, ACTIVE],
	[/⛔|🚫/u, BLOCKED],
];
const EMOJI_NOISE =
	/(✅|✔|☑|🚧|🔄|⏳|🟡|🟢|🔴|⚪|⬜|⛔|🚫|❌|📅|🛫|➕|⏫|🔼|🔽)️?(\s*\d{4}-\d{2}-\d{2})?/gu;
const STATE_WORD =
	"(?:done|completed?|in[ -]progress|wip|pending|not started|planned|shipped|blocked)";
const TRAILING_STATE = new RegExp(
	`\\s*(?:[([]\\s*${STATE_WORD}(?:\\s+\\d{4}-\\d{2}-\\d{2})?\\s*[)\\]]|[-–—:|]\\s*${STATE_WORD}(?:\\s+\\d{4}-\\d{2}-\\d{2})?)\\s*$`,
	"i",
);
const PROGRESS = /\s*[([]\s*(\d+\s*\/\s*\d+|\d{1,3}\s*%)[^)\]]*[)\]]\s*$/;
const ISSUE_REFS = /\s*\(\s*#\d+(\s*,\s*#\d+)*\s*\)\s*$/;
/** Real tags only: "foo<int>" is part of the title. */
const HTML_TAG =
	/<\/?(a|b|i|u|s|p|em|br|hr|del|ins|sub|sup|div|img|kbd|code|span|mark|font|small|strong|summary|details)\b[^>]*>/gi;
const KEY =
	/^([A-Z]{1,5}-?\d{1,4}(?:\.\d+)*|\d+(?:\.\d+)+)(?:[.:)\]]|\s+[-–—])?\s+(?=\S)/;

function emojiStatus(raw: string): PlanStatus | undefined {
	return EMOJI.find(([emoji]) => emoji.test(raw))?.[1];
}

/** The words of a heading or item, without markup or status. A number stays. */
function label(raw: string): { title: string; key?: string } {
	const title = raw
		.replace(HTML_TAG, "")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])/g, "$1")
		.replace(/\*\*|__(?=\S)|(?<=\S)__|~~|`/g, "")
		.replace(EMOJI_NOISE, "")
		.replace(PROGRESS, "")
		.replace(ISSUE_REFS, "")
		.replace(TRAILING_STATE, "")
		.replace(/\s+/g, " ")
		.trim()
		// "## [Version 0.3]": an unresolved reference link.
		.replace(/^\[([^\]]*)\]$/, "$1");
	// The key helps tell nodes apart; the title keeps what the user wrote.
	return { title, key: KEY.exec(title)?.[1] };
}

interface Raw {
	kind: "heading" | "item" | "text";
	depth: number;
	text: string;
	mark?: string;
}

const FENCE = /^\s*(`{3,}|~{3,})/;

/** One line at a time: what of it lies outside code fences and comments. */
function scanner(): (line: string) => string | undefined {
	let fence = "";
	let comment = false;
	const afterComment = (line: string) => {
		if (!comment) return line;
		const end = line.indexOf("-->");
		if (end < 0) return undefined;
		comment = false;
		return line.slice(end + 3);
	};
	return (raw) => {
		if (fence) {
			if (FENCE.exec(raw)?.[1].startsWith(fence)) fence = "";
			return undefined;
		}
		const line = afterComment(raw);
		if (line === undefined) return undefined;
		fence = FENCE.exec(line)?.[1] ?? "";
		if (fence) return undefined;
		const [kept, open] = stripComments(line);
		comment = open;
		return kept;
	};
}

const UNDERLINE = /^ {0,3}(=+|-{2,})\s*$/;
/** A line that can be a heading's text: not a list, quote, table or heading. */
const PARAGRAPH = /^ {0,3}(?![-*+>|#\s]|\d+[.)])\S/;

/** "Title" underlined with === or --- reads as "#" or "##". */
function underlined(lines: string[]): string[] {
	const out: string[] = [];
	for (const line of lines) {
		const mark = UNDERLINE.exec(line)?.[1];
		const above = out.at(-1) ?? "";
		if (mark && PARAGRAPH.test(above))
			out[out.length - 1] =
				`${mark.startsWith("=") ? "#" : "##"} ${above.trim()}`;
		else out.push(line);
	}
	return out;
}

/** The lines outside code fences, HTML comments and frontmatter. */
function visibleLines(text: string): string[] {
	const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
	return underlined(
		body
			.split(/\r?\n/)
			.map(scanner())
			.filter((line) => line !== undefined),
	);
}

/** `line` without its comments, and whether one is still open at its end. */
function stripComments(line: string): [string, boolean] {
	// A "<!--" quoted as inline code opens nothing.
	const masked = line.replace(/`[^`]*`/g, (code) => "_".repeat(code.length));
	let kept = "";
	let from = 0;
	for (;;) {
		const start = masked.indexOf("<!--", from);
		if (start < 0) return [kept + line.slice(from), false];
		kept += line.slice(from, start);
		const end = masked.indexOf("-->", start + 4);
		if (end < 0) return [kept, true];
		from = end + 3;
	}
}

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(\s+#+)?\s*$/;
/** A line that is one bold phrase heads the list under it ("**v2.0**"). */
const BOLD_HEADING = /^\*\*([^*]+)\*\*:?\s*$/;
const ITEM = /^([ \t>]*?)([ \t]*)(?:[-*+]|\d{1,3}[.)])[ \t]+(.*)$/;
const BOX = /^\[([ xX✓✔✅~\-/>!?*.])\]\*?(?:\s+|$|(?=[\p{L}\p{N}`]))(.*)$/u;

function parseLine(line: string): Raw {
	const heading = HEADING.exec(line);
	if (heading)
		return { kind: "heading", depth: heading[1].length, text: heading[2] };
	const bold = BOLD_HEADING.exec(line);
	if (bold) return { kind: "heading", depth: 7, text: bold[1] };
	const item = ITEM.exec(line);
	const depth = (s: string) => s.replace(/\t/g, "    ").length;
	if (!item)
		return {
			kind: "text",
			depth: depth(/^[ \t]*/.exec(line)?.[0] ?? ""),
			text: line.trim(),
		};
	const box = BOX.exec(item[3]);
	return {
		kind: "item",
		// The space after ">" is the quote's, not the item's indent.
		depth: depth(item[1].includes(">") ? item[2].slice(1) : item[2]),
		text: box ? box[2] : item[3],
		mark: box?.[1],
	};
}

interface Draft {
	kind: "file" | "heading" | "item";
	depth: number;
	title: string;
	key?: string;
	/** From the line itself: its checkbox, or a status emoji. */
	own?: PlanStatus;
	boxed: boolean;
	notes: string[];
	children: Draft[];
}

function draft(raw: Raw, marks: Record<string, PlanStatus>): Draft {
	const box = raw.mark === undefined ? undefined : marks[raw.mark];
	const emoji = emojiStatus(raw.text);
	return {
		kind: raw.kind === "heading" ? "heading" : "item",
		depth: raw.depth,
		...label(raw.text),
		// An unticked box marked ✅ is still what the emoji says.
		own: box && box !== OPEN ? box : (emoji ?? box),
		boxed: box !== undefined,
		notes: [],
		children: [],
	};
}

/** Attach `node` under the nearest shallower entry of `stack`. */
function nest(stack: Draft[], node: Draft): void {
	while (stack.length > 1) {
		const top = stack[stack.length - 1];
		const under =
			node.kind === "heading"
				? top.kind === "item" || top.depth >= node.depth
				: top.kind === "item" && top.depth >= node.depth;
		if (!under) break;
		stack.pop();
	}
	stack[stack.length - 1].children.push(node);
	stack.push(node);
}

function addText(stack: Draft[], raw: Raw): void {
	const top = stack[stack.length - 1];
	if (!raw.text || top.kind !== "item") return;
	if (raw.depth > top.depth) top.notes.push(raw.text);
	// Unindented prose ends the list.
	else while (stack[stack.length - 1].kind === "item") stack.pop();
}

function outline(text: string): Draft {
	const root: Draft = {
		kind: "file",
		depth: 0,
		title: "",
		boxed: false,
		notes: [],
		children: [],
	};
	const stack = [root];
	const marks = legend(text);
	for (const line of visibleLines(text)) {
		const raw = parseLine(line);
		if (raw.kind === "text") addText(stack, raw);
		else nest(stack, draft(raw, marks));
	}
	return root;
}

/**
 * Keep what tracks progress: boxed or emoji-marked lines and what leads to
 * them. With `all` (a file with none) the headings themselves are the plan.
 */
function prune(node: Draft, all: boolean): Draft[] {
	const children = node.children.flatMap((c) => prune(c, all));
	const tracked = node.boxed || node.own !== undefined;
	const listed = tracked || (all && node.kind === "heading");
	if (!listed && children.length === 0) return [];
	// A blank "- [ ]" is a placeholder, but its children still count.
	if (!node.title) return children;
	return [{ ...node, children }];
}

function rollUp(statuses: PlanStatus[]): PlanStatus {
	if (statuses.length === 0) return OPEN;
	if (statuses.every((s) => s.category === "done")) return DONE;
	const started = statuses.some((s) => s === DONE || s === ACTIVE);
	return started ? ACTIVE : OPEN;
}

function statusOf(node: Draft, children: PlanStatus[]): PlanStatus {
	if (!node.own) return rollUp(children);
	// A partly ticked group is under way, whatever its own box says.
	return node.own === OPEN && rollUp(children) !== OPEN ? ACTIVE : node.own;
}

const TYPES = { file: "plan", heading: "phase", item: "step" } as const;
const typeOf = ({ kind, title }: Draft) =>
	kind === "heading" && /\bmilestone\b/i.test(title)
		? "milestone"
		: TYPES[kind];

function toNode(node: Draft): { node: PlanNode; status: PlanStatus } {
	const built = node.children.map(toNode);
	const status = statusOf(
		node,
		built.map((b) => b.status),
	);
	const out: PlanNode = {
		title: node.title,
		status: status.id,
		type: typeOf(node),
	};
	if (node.key) out.key = node.key;
	if (node.notes.length) out.notes = node.notes.join("\n");
	if (built.length) out.children = built.map((b) => b.node);
	return { node: out, status };
}

const tracks = (node: Draft): boolean =>
	node.boxed || node.own !== undefined || node.children.some(tracks);

/**
 * A TODO.md of prose, "task-history.md" or a decision record about query plans
 * has a plan-like name too: only checkboxes or status marks make it a plan.
 */
function readFile({ path, text }: PlanFile): PlanNode[] {
	const root = outline(text);
	if (!tracks(root)) return [];
	let top = root.children.flatMap((c) => prune(c, false));
	// A lone top heading only names the file again.
	if (
		top.length === 1 &&
		top[0].kind === "heading" &&
		top[0].depth === 1 &&
		!top[0].own
	)
		top = top[0].children;
	const { node } = toNode({ ...root, title: path, children: top });
	node.stableKey = `file:${path}`;
	node.source = path;
	return [node];
}

export const checklistReader: PlanReader = {
	format: "checklist",
	label: "Checklists",
	matches,
	read: (files) => ({
		nodes: files.flatMap(readFile),
		statuses: STATUSES,
		problems: [],
	}),
};
