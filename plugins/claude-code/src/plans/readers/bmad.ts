/**
 * BMAD-METHOD plan files: sprint-status.yaml, epic files, and story files
 * (v4 "## Status", v6 sprint-status, ticket-tree frontmatter).
 */
import type {
	Category,
	PlanFile,
	PlanNode,
	PlanReader,
	PlanResult,
	PlanStatus,
} from "../types";

/* ---------- which files ---------- */

const IGNORED_DIR =
	/(^|\/)(\.bmad[^/]*|_bmad|bmad-core|bmad-agent|\.claude|\.agents|\.cursor|\.cline|\.codex|\.gemini|\.github|\.opencode|\.windsurf|\.logs|\.working|skills|templates?|node_modules|fixtures|__fixtures__|examples?|expansion-packs|web-bundles|archived?|_archive)\//i;
const SPRINT_FILE = /(^|\/)sprint-status\.ya?ml$/i;
const STORY_DIR =
	/(^|\/)(stories|implementation-artifacts|sprint-artifacts|_bmad-output)\//;
const NUMBERED_NAME =
	/^((story[-_.]?|s)?\d{1,3}[a-z]?[-.]\d{1,3}[a-z]?([-_.].*)?|spec-.+|tech-spec-.+|[a-z]{1,4}-[a-z]\d{2,}-.+)\.md$/i;
/** "story-<words>.md" is a story only where stories live, not any planning note. */
const WORD_STORY =
	/(^|\/)(stories|implementation-artifacts|sprint-artifacts|tickets|backlog|epic-[^/]+)\/([^/]+\/)?story[-_][^/]+\.md$/i;
const EPIC_DIR =
	/(^|\/)(docs|\.docs|_bmad-output|prd|epics|planning[^/]*|[^/]*artifacts)\//;
const EPIC_NAME = /^(epics([-_].*)?|epic[-_.].+|[\w.]+[-_]epics)\.md$/i;
const NOT_A_PLAN =
	/(template|readiness|retro|[-_.](list|context|review|summary|report|notes|checklist|validation|evidence|results)\.md$|^validation-)/i;

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function isEpicFile(path: string): boolean {
	return EPIC_DIR.test(path) && EPIC_NAME.test(baseName(path));
}

function matches(path: string): boolean {
	if (IGNORED_DIR.test(path)) return false;
	if (SPRINT_FILE.test(path)) return true;
	if (NOT_A_PLAN.test(baseName(path))) return false;
	if (isEpicFile(path)) return true;
	return (
		STORY_DIR.test(path) &&
		(NUMBERED_NAME.test(baseName(path)) || WORD_STORY.test(path))
	);
}

/* ---------- statuses ---------- */

/** Known words, with how far along each is (to settle two files that disagree). */
const KNOWN: Record<string, [Category, number]> = {
	backlog: ["open", 0],
	"not-started": ["open", 0],
	todo: ["open", 0],
	planned: ["open", 0],
	pending: ["open", 0],
	optional: ["open", 0],
	draft: ["open", 1],
	drafted: ["open", 1],
	contexted: ["open", 1],
	approved: ["open", 2],
	ready: ["open", 2],
	"ready-for-dev": ["open", 2],
	blocked: ["waiting", 3],
	"on-hold": ["waiting", 3],
	"in-progress": ["active", 3],
	inprogress: ["active", 3],
	"in-development": ["active", 3],
	active: ["active", 3],
	partial: ["active", 3],
	review: ["waiting", 4],
	"in-review": ["waiting", 4],
	"ready-for-review": ["waiting", 4],
	"code-review": ["waiting", 4],
	"ready-for-done": ["waiting", 4],
	"awaiting-review": ["waiting", 4],
	built: ["done", 5],
	implemented: ["done", 5],
	done: ["done", 5],
	complete: ["done", 5],
	completed: ["done", 5],
	merged: ["done", 5],
	shipped: ["done", 5],
	closed: ["done", 5],
	cancelled: ["done", 5],
	canceled: ["done", 5],
	dropped: ["done", 5],
	superseded: ["done", 5],
	absorbed: ["done", 5],
	deferred: ["waiting", 3],
	"wont-do": ["done", 5],
};

const rank = (id: string) => KNOWN[id]?.[1] ?? 0;
const category = (id: string): Category => KNOWN[id]?.[0] ?? "open";

/** "✅ **Ready for Review** (2026-01-01)" -> "ready-for-review". */
function statusId(raw: string | undefined): string | undefined {
	const words = (raw ?? "")
		.toLowerCase()
		.split(/\s[-–—(]|[(.;:,|\n]/u)[0]
		?.replace(/_/g, "-")
		.match(/[\p{L}\p{N}]+(-[\p{L}\p{N}]+)*/gu);
	if (!words) return undefined;
	for (let n = Math.min(3, words.length); n > 0; n--) {
		const id = words.slice(0, n).join("-");
		if (KNOWN[id]) return id;
	}
	return words.find((w) => KNOWN[w]) ?? words.slice(0, 3).join("-");
}

const furthest = (a: string | undefined, b: string | undefined) =>
	a === undefined || (b !== undefined && rank(b) > rank(a)) ? b : a;

/** A group's status from its children. */
function derived(children: PlanNode[]): string {
	const of = children
		.filter((c) => c.type !== "gate")
		.map((c) => category(c.status));
	if (of.length > 0 && of.every((c) => c === "done")) return "done";
	return of.some((c) => c !== "open") ? "in-progress" : "backlog";
}

/* ---------- parsing ---------- */

interface Story {
	id: string;
	epic?: string;
	title?: string;
	rank: number;
	status?: string;
	fileStatus?: string;
	tasks: PlanNode[];
	source?: string;
}

interface Epic {
	num: string;
	title?: string;
	rank: number;
	status?: string;
	retro?: string;
	source?: string;
}

interface Unit {
	epics: Map<string, Epic>;
	stories: Map<string, Story>;
}

const EDGE_MARKS =
	/^(?:\p{Extended_Pictographic}|\uFE0F|\s)+|(?:\p{Extended_Pictographic}|\uFE0F|\s)+$/gu;

const clean = (text: string) =>
	text
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<!--.*?-->/g, "")
		.replace(/[*`✅]|~~|__/g, "")
		.replace(EDGE_MARKS, "")
		.trim();

const unquote = (text: string) => text.trim().replace(/^(["'])(.*)\1$/, "$2");

const humanize = (slug: string) => {
	const words = slug.replace(/[-_]+/g, " ").trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
};

/** "04a" and "4a" are the same number. */
const num = (n: string) => n.toLowerCase().replace(/^0+(?=\d)/, "");

function frontmatter(text: string): Record<string, string> {
	const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
	const out: Record<string, string> = {};
	for (const m of block.matchAll(/^([A-Za-z_]+):[ \t]*(.+)$/gm))
		out[m[1].toLowerCase()] = unquote(m[2]);
	return out;
}

/** Lines outside fenced code blocks. */
function prose(text: string): string[] {
	let fenced = false;
	return text.split(/\r?\n/).filter((line) => {
		if (/^\s*(```|~~~)/.test(line)) {
			fenced = !fenced;
			return false;
		}
		return !fenced;
	});
}

/** Put a title on an epic or story; the lowest rank (best source) wins. */
function name(item: Epic | Story, title: string, rank: number): void {
	if (title && rank < item.rank) {
		item.title = title;
		item.rank = rank;
	}
}

function epicOf(unit: Unit, n: string): Epic {
	let epic = unit.epics.get(n);
	if (!epic) {
		epic = { num: n, rank: 9 };
		unit.epics.set(n, epic);
	}
	return epic;
}

function storyOf(unit: Unit, id: string, epic: string | undefined): Story {
	let story = unit.stories.get(id);
	if (!story) {
		story = { id, epic, rank: 9, tasks: [] };
		unit.stories.set(id, story);
		if (epic) epicOf(unit, epic);
	}
	return story;
}

/* ----- sprint-status.yaml ----- */

interface Pair {
	key: string;
	value: string;
}

const YAML_LINE = /^(\s*)["']?([\w.-]+)["']?\s*:\s*(.*)$/;

/** The lines of the development_status block, or of the whole file. */
function statusBlock(text: string): string[] {
	const lines = text.split(/\r?\n/);
	const start = lines.findIndex((l) => /^\s*development[_-]status\s*:/.test(l));
	if (start < 0) return lines;
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((l) => /^[^\s#]/.test(l));
	return end < 0 ? rest : rest.slice(0, end);
}

interface Parent {
	key: string;
	indent: number;
}

const scalar = (rest: string) =>
	/^["']?([A-Za-z][\w -]*)/.exec(rest)?.[1].trim();

/** `key: word` entries, and `key:` with a `status: word` line under it. */
function statusPairs(text: string): Pair[] {
	const out: Pair[] = [];
	let parent: Parent = { key: "", indent: Number.POSITIVE_INFINITY };
	const add = (key: string, value: string | undefined) => {
		if (value) out.push({ key, value });
	};
	for (const line of statusBlock(text)) {
		const m = YAML_LINE.exec(line);
		if (!m) continue;
		const [, indent, key, rest] = m;
		if (/^(\s*#.*)?$/.test(rest)) parent = { key, indent: indent.length };
		else if (indent.length <= parent.indent) add(key, scalar(rest));
		else if (key === "status") add(parent.key, scalar(rest));
	}
	return out;
}

const STORY_KEY = /^(?:story-)?(\d+[a-z]?)[-.](\d+[a-z]?)(?:[-_.](.*))?$/i;
const EPIC_KEY = /^epic-?([\w]+?)(-retro(?:spective)?)?$/i;

function addStoryKey(unit: Unit, pair: Pair, path: string): boolean {
	const m = STORY_KEY.exec(pair.key);
	if (!m) return false;
	let id = `${num(m[1])}.${num(m[2])}`;
	const seen = unit.stories.get(id);
	// Two sprint keys with one number are two stories.
	if (seen?.status !== undefined) id = pair.key;
	const story = storyOf(unit, id, num(m[1]));
	story.source ??= path;
	story.status = statusId(pair.value);
	name(story, humanize(m[3] ?? ""), 3);
	return true;
}

function addEpicKey(unit: Unit, pair: Pair, path: string): boolean {
	const m = EPIC_KEY.exec(pair.key);
	if (!m) return false;
	const epic = epicOf(unit, num(m[1]));
	epic.source ??= path;
	if (m[2]) epic.retro = statusId(pair.value);
	else epic.status = statusId(pair.value);
	return true;
}

/** Records of hand-made trackers: "- id: X" followed by title: and status:. */
function addRecords(unit: Unit, { text, path }: PlanFile): void {
	const records = text.split(/^\s*-\s+(?=(?:id|key|story|name)\s*:)/m).slice(1);
	for (const record of records) {
		const field = (k: string) =>
			unquote(new RegExp(`^\\s*${k}\\s*:(.*)$`, "m").exec(record)?.[1] ?? "");
		const id = field("id") || field("key") || field("story") || field("name");
		if (!id) continue;
		const story = storyOf(unit, id, undefined);
		story.source ??= path;
		story.status = statusId(field("status"));
		name(story, clean(field("title") || field("name") || humanize(id)), 3);
	}
}

function readSprint(unit: Unit, file: PlanFile): void {
	let found = 0;
	for (const pair of statusPairs(file.text)) {
		if (statusId(pair.value) === undefined) continue;
		if (addStoryKey(unit, pair, file.path) || addEpicKey(unit, pair, file.path))
			found++;
		else if (/^[a-z]+-[a-z]?\d+-|^\d+-/i.test(pair.key)) {
			const story = storyOf(unit, pair.key, undefined);
			story.source ??= file.path;
			story.status = statusId(pair.value);
			name(story, humanize(pair.key.replace(/^([a-z]+-)?[a-z]?\d+-/i, "")), 3);
			found++;
		}
	}
	if (found === 0) addRecords(unit, file);
}

/* ----- epic files ----- */

const EPIC_HEADING =
	/^#{1,4}\s+(?:[^\p{L}\p{N}#]*)(?:[\w-]+\s+)?Epic\s+(\d+[a-z]?)\b\s*(?:[:：.\-–—|]\s*(.*))?$/iu;
const STORY_HEADING =
	/^#{2,5}\s+(?:[^\p{L}\p{N}#]*)Story\s+(\d+[a-z]?)(?:[.-](\d+[a-z]?))?\b\s*(?:[:：.\-–—|]\s*)?(.*)$/iu;

function epicHeading(unit: Unit, line: string): string | undefined {
	const m = EPIC_HEADING.exec(line);
	if (!m) return undefined;
	const epic = epicOf(unit, num(m[1]));
	// "## Epic 1: Name (Phase 2) ✅" keeps the name only.
	name(
		epic,
		clean((m[2] ?? "").replace(/\s*[([][^)\]]*[)\]]\s*\S{0,3}$/u, "")),
		1,
	);
	return epic.num;
}

function storyHeading(
	unit: Unit,
	line: string,
	current: string | undefined,
): boolean {
	const m = STORY_HEADING.exec(line);
	const epic = m && (m[2] ? m[1] : current);
	if (!m || !epic) return false;
	const id = `${num(epic)}.${num(m[2] ?? m[1])}`;
	const story = storyOf(unit, id, num(epic));
	name(story, clean(m[3]), 1);
	return true;
}

/** An epic file with no "Epic N" heading is one epic, named by its title. */
function wholeFileEpic(unit: Unit, file: PlanFile): void {
	const stem = baseName(file.path).replace(/\.md$/i, "");
	const n = /^epic[-_.]?(\d+[a-z]?)/i.exec(stem)?.[1];
	const heading = prose(file.text).find((l) => /^#\s+\S/.test(l));
	const title = frontmatter(file.text).title ?? clean(heading?.slice(1) ?? "");
	const epic = epicOf(unit, n ? num(n) : stem.toLowerCase());
	epic.source = file.path;
	name(
		epic,
		title || humanize(stem.replace(/^epic[-_.]?(\d+[a-z]?[-_.]?)?/i, "")),
		2,
	);
}

function readEpics(unit: Unit, file: PlanFile): void {
	let current: string | undefined;
	let found = false;
	for (const line of prose(file.text)) {
		const epic = epicHeading(unit, line);
		if (epic) {
			current = epic;
			epicOf(unit, epic).source = file.path;
		}
		const story = storyHeading(unit, line, current);
		if (story || epic) found = true;
	}
	if (!found) wholeFileEpic(unit, file);
}

/* ----- story files ----- */

/** The status a story file states: frontmatter, "## Status" section, or a "Status:" line. */
function statedStatus(text: string, lines: string[]): string | undefined {
	const fm = frontmatter(text).status;
	if (fm) return statusId(fm);
	const at = lines.findIndex((l) => /^#{2,4}\s+(\d+\.\s*)?Status\b/i.test(l));
	if (at >= 0) {
		const heading = /Status\s*[:：-]\s*(.+)$/i.exec(lines[at])?.[1];
		const next = lines.slice(at + 1).find((l) => clean(l));
		const value = heading ?? (next?.startsWith("#") ? undefined : next);
		if (value)
			return statusId(clean(value.replace(/^\s*([-*>]\s+)?(\[x\]\s*)?/i, "")));
	}
	const line = lines.find((l) =>
		/^\s*(>\s*|[-*]\s+)?(\*\*)?Status(\*\*)?\s*[:：]/i.test(l),
	);
	return line
		? statusId(clean(line.slice(line.search(/[:：]/) + 1)))
		: undefined;
}

const MARKS: Record<string, string> = {
	" ": "not-started",
	x: "done",
	"~": "in-progress",
	"-": "in-progress",
	"/": "in-progress",
};

function taskNode(mark: string, text: string): PlanNode {
	let title = clean(text)
		.replace(/\s*\((ACs?|FR)\b[^)]*\)/gi, "")
		.trim();
	const key = /^(?:(?:sub)?task\s+)?(\d+(?:\.\d+)*)\s*[:.)\-–]\s+/i.exec(title);
	if (key) title = title.slice(key[0].length);
	const node: PlanNode = {
		title: title || clean(text),
		status: MARKS[mark.toLowerCase()],
		type: "step",
	};
	if (key) node.key = key[1];
	return node;
}

const BOX = /^(\s*)(?:[-*+]|\d+\.)\s+\[([ xX~/-])\]\s+(.+)$/;

/** The lines under "Tasks" headings, deeper headings included. */
function taskLines(lines: string[]): string[] {
	let level = 0;
	return lines.filter((line) => {
		const heading = /^(#{2,6})\s+(.*)$/.exec(line);
		if (!heading) return level > 0;
		if (!level || heading[1].length <= level)
			level = /\btasks?\b/i.test(heading[2]) ? heading[1].length : 0;
		return false;
	});
}

/** Checkboxes of the "Tasks" sections, nested by indent. */
function tasksOf(lines: string[]): PlanNode[] {
	const roots: PlanNode[] = [];
	const stack: { indent: number; node: PlanNode }[] = [];
	for (const line of taskLines(lines)) {
		const box = BOX.exec(line);
		if (!box) continue;
		const indent = box[1].replace(/\t/g, "    ").length;
		const node = taskNode(box[2], box[3]);
		while (stack.length && stack[stack.length - 1].indent >= indent)
			stack.pop();
		const parent = stack[stack.length - 1]?.node;
		if (parent) {
			parent.children ??= [];
			parent.children.push(node);
		} else roots.push(node);
		stack.push({ indent, node });
	}
	return roots;
}

/** What the boxes show when a file states no status. */
function fromTasks(tasks: PlanNode[]): string | undefined {
	if (tasks.length === 0) return undefined;
	if (tasks.every((t) => t.status === "done")) return "done";
	const started = tasks.some(
		(t) =>
			t.status !== "not-started" ||
			t.children?.some((c) => c.status === "done"),
	);
	return started ? "in-progress" : undefined;
}

const NUMBERED =
	/^(?:(?:story|spec)[-_.]?|s)?(\d{1,3}[a-z]?)[-.](\d{1,3}[a-z]?)(?:[-_.](.*?))?$/i;

interface Ident {
	id: string;
	epic?: string;
	slug: string;
}

/** Which story a file is: by its number, else its name and epic folder. */
function identOf(path: string): Ident {
	const stem = baseName(path)
		.replace(/\.md$/i, "")
		.replace(/\.story$/i, "")
		.replace(/-plan$/i, "");
	const m = NUMBERED.exec(stem);
	if (m)
		return {
			id: `${num(m[1])}.${num(m[2])}`,
			epic: num(m[1]),
			slug: m[3] ?? "",
		};
	const folder = /(?:^|\/)epic-([^/]+)\/(?:tickets\/)?[^/]+$/.exec(path)?.[1];
	const epic =
		folder && num(/^\d+[a-z]?(?=-|$)/.exec(folder)?.[0] ?? `epic-${folder}`);
	const slug = stem.replace(/^(story|spec)[-_]/i, "");
	return { id: slug.toLowerCase(), epic, slug: slug.replace(/^\d+[-_]/, "") };
}

function headingTitle(text: string, lines: string[]): string {
	const heading = lines.find((l) => /^#\s+\S/.test(l))?.slice(1);
	const raw = clean(frontmatter(text).title ?? heading ?? "");
	return raw
		.replace(/^((tech[- ]spec|spec|story)\b[-_#:\s]*)+/i, "")
		.replace(/^S?\d+[a-z]?([.-]\d+[a-z]?)*\s*[:：.\-–—|]?\s+/i, "")
		.replace(/^[:：\-–—]\s*/, "")
		.trim();
}

function readStory(unit: Unit, file: PlanFile): void {
	const ident = identOf(file.path);
	const lines = prose(file.text);
	let story = storyOf(unit, ident.id, ident.epic);
	// A second story with the same number is its own story; a "-plan" file is not.
	const slug = humanize(ident.slug);
	if (story.rank === 2 && !/-plan\.md$/i.test(file.path))
		story = storyOf(unit, file.path, ident.epic);
	const title = headingTitle(file.text, lines);
	story.source = file.path;
	name(story, title, /-plan\.md$/i.test(file.path) ? 2.5 : 2);
	name(story, slug || humanize(ident.id), 4);
	const tasks = tasksOf(lines);
	story.fileStatus = furthest(
		story.fileStatus,
		statedStatus(file.text, lines) ?? fromTasks(tasks),
	);
	if (story.tasks.length === 0) story.tasks = tasks;
}

/* ---------- units: one per BMAD project in the repo ---------- */

const ANCHOR =
	/(^|\/)(_bmad-output|\.?docs|stories|implementation-artifacts|sprint-artifacts|planning-artifacts|planning|epics|prd)\//;

function prefixOf(path: string): string {
	const at = ANCHOR.exec(path);
	if (at) return path.slice(0, at.index);
	return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

/** A sprint file in implementation-artifacts/<name>/ makes <name> its own project. */
function subProjects(files: PlanFile[]): string[] {
	return files.flatMap((f) => {
		const m =
			/(?:implementation|sprint)-artifacts\/([^/]+)\/sprint-status/.exec(
				f.path,
			);
		return m ? [m[1]] : [];
	});
}

function unitKey(path: string, subs: string[]): string {
	const sub = subs.find((s) => path.includes(`/${s}/`));
	return [prefixOf(path), sub].filter(Boolean).join("/");
}

/* ---------- tree ---------- */

const byNumber = (a: string, b: string) =>
	a.localeCompare(b, "en", { numeric: true });

function storyNode(story: Story): PlanNode {
	const numbered = /^\d+[a-z]?\.\d+[a-z]?$/.test(story.id);
	const node: PlanNode = {
		title:
			story.title ||
			(numbered ? `Story ${story.id}` : humanize(baseName(story.id))),
		status: furthest(story.status, story.fileStatus) ?? "backlog",
		type: "plan",
	};
	if (numbered) node.key = story.id;
	if (story.source) node.source = story.source;
	if (story.tasks.length) node.children = story.tasks;
	return node;
}

function epicStatus(epic: Epic, children: PlanNode[]): string {
	const fromChildren = derived(children);
	if (epic.status === undefined) return fromChildren;
	// A sprint file left at "backlog" does not hide work that has started.
	return rank(epic.status) === 0 && fromChildren !== "backlog"
		? fromChildren
		: epic.status;
}

function epicNode(epic: Epic, stories: Story[]): PlanNode {
	const children = stories.map(storyNode);
	const status = epicStatus(epic, children);
	if (epic.retro)
		children.push({
			title: "Retrospective",
			status: epic.retro,
			type: "gate",
			stableKey: `retro:${epic.num}`,
		});
	const fallback = /^\d/.test(epic.num)
		? `Epic ${epic.num}`
		: humanize(epic.num.replace(/^epic-/, ""));
	return {
		title: epic.title || fallback,
		status,
		type: "phase",
		stableKey: `epic:${epic.num}`,
		source: epic.source,
		...(/^\d/.test(epic.num) && { key: epic.num }),
		children,
	};
}

function unitNodes(unit: Unit): PlanNode[] {
	const stories = [...unit.stories.values()].sort((a, b) =>
		byNumber(a.id, b.id),
	);
	const epics = [...unit.epics.values()]
		.sort((a, b) => byNumber(a.num, b.num))
		.map((e) =>
			epicNode(
				e,
				stories.filter((s) => s.epic === e.num),
			),
		);
	return [...epics, ...stories.filter((s) => !s.epic).map(storyNode)];
}

function readFile(unit: Unit, file: PlanFile): void {
	if (SPRINT_FILE.test(file.path)) readSprint(unit, file);
	else if (isEpicFile(file.path)) readEpics(unit, file);
	else readStory(unit, file);
}

/** Epic files first, then story files, then the sprint file, so duplicates settle. */
const order = (path: string) =>
	SPRINT_FILE.test(path) ? 0 : isEpicFile(path) ? 1 : 2;

function collectUnits(
	files: PlanFile[],
	problems: PlanResult["problems"],
): Map<string, Unit> {
	const subs = subProjects(files);
	const units = new Map<string, Unit>();
	for (const file of [...files].sort((a, b) => order(a.path) - order(b.path))) {
		if (file.text.includes("\0")) {
			problems.push({ path: file.path, message: "not a text file" });
			continue;
		}
		const key = unitKey(file.path, subs);
		const unit = units.get(key) ?? { epics: new Map(), stories: new Map() };
		units.set(key, unit);
		readFile(unit, file);
	}
	return units;
}

function topNodes(units: Map<string, Unit>): PlanNode[] {
	const groups = [...units]
		.sort(([a], [b]) => byNumber(a, b))
		.map(([key, unit]) => ({ key, nodes: unitNodes(unit) }))
		.filter((g) => g.nodes.length > 0);
	if (groups.length < 2) return groups[0]?.nodes ?? [];
	return groups.map((g) => ({
		title: g.key || "Main project",
		status: derived(g.nodes),
		type: "milestone",
		stableKey: `project:${g.key}`,
		children: g.nodes,
	}));
}

function statusesOf(
	nodes: PlanNode[],
	into = new Map<string, PlanStatus>(),
): PlanStatus[] {
	for (const node of nodes) {
		const id = node.status;
		if (!into.has(id))
			into.set(id, { id, label: humanize(id), category: category(id) });
		statusesOf(node.children ?? [], into);
	}
	return [...into.values()];
}

export const bmadReader: PlanReader = {
	format: "bmad",
	label: "BMAD",
	matches,
	read(files) {
		const problems: PlanResult["problems"] = [];
		const nodes = topNodes(collectUnits(files, problems));
		return { nodes, statuses: statusesOf(nodes), problems };
	},
};
