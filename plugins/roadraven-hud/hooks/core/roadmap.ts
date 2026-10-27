// GENERATED from packages/hud-core/src/roadmap.ts by scripts/sync-hud-core.ts — do not edit.
import type { HudConnKind, HudNode } from "./types";

export type RawNode = {
	id: string;
	title: string;
	status: string;
	type?: string;
	notes?: string;
	metadata?: Record<string, unknown>;
	children?: RawNode[];
};

// Roadmap text and tool arguments are drawn in a terminal: drop control
// characters (escape sequences included) before any of it reaches the screen.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
export const clean = (s: string) => s.replace(CONTROL, " ");

// Notes keep their newlines and tabs (Markdown draws them); every other control character goes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point
const NOTES_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
export const cleanNotes = (s: string) =>
	s.replace(/\r\n?/g, "\n").replace(NOTES_CONTROL, " ").trim();

// The pane appends `**UAT failed** (date): reason` on a Fail; the last such entry is the latest reason.
const FAILED = /\*\*UAT failed\*\* \(([^)]*)\): *([^\n]*)/g;
export function lastFailure(notes = "") {
	const m = [...notes.matchAll(FAILED)].pop();
	return m && { date: m[1] ?? "", reason: (m[2] ?? "").trim() };
}

export const isUat = (n: { type?: string }) => n.type?.toLowerCase() === "uat";
// Ready to test: in-progress. A blocked one failed and is the agent's to fix; it comes back in-progress.
export const isReadyUat = (n: HudNode) =>
	isUat(n) && n.status === "in-progress";
export const isFixingUat = (n: HudNode) => isUat(n) && n.status === "blocked";

// --- why RoadRaven can't be reached, in plain words ---------------------------------------------

// The code of a structured tool error, `Error (<code>): message`, as the RoadRaven server writes it.
export const codeOf = (text: string) => /^Error \(([a-z_]+)\)/.exec(text)?.[1];

const CODE_KINDS: Record<string, HudConnKind> = {
	app_not_running: "offline",
	no_file_loaded: "noFile",
	result_too_large: "tooLarge",
};

const CONN_RULES: [HudConnKind, RegExp][] = [
	["connecting", /no connected MCP tool|not connected|no server/i],
	// Claude Code swaps an over-limit tool result for a plain-text notice.
	["tooLarge", /exceeds maximum allowed tokens|characters\).*exceeds/i],
];

export const CONN = {
	connecting: { text: "Connecting to RoadRaven…", ink: "tertiary" },
	offline: {
		text: "RoadRaven isn't running. Start the app and the pane reconnects on its own.",
		ink: "blocked",
	},
	noFile: { text: "Open a roadmap in RoadRaven.", ink: "accent" },
	tooLarge: {
		text: "This roadmap is too large for Claude Code's MCP output limit. Update the RoadRaven plugin, or raise MAX_MCP_OUTPUT_TOKENS.",
		ink: "blocked",
	},
	other: { text: "Can't reach RoadRaven", ink: "blocked" },
} as const;

const codeKind = (err: string): HudConnKind | undefined =>
	CODE_KINDS[codeOf(err) ?? ""];
const ruleKind = (err: string) =>
	CONN_RULES.find(([, re]) => re.test(err))?.[0];
export const connKind = (err: string): HudConnKind =>
	codeKind(err) ?? ruleKind(err) ?? "other";

// Answers that don't change while the servers come up.
const STEADY: ReadonlySet<HudConnKind> = new Set(["noFile", "tooLarge"]);

// Shortly after start the MCP servers may not be up yet: nothing is red then.
export const shownKind = (err: string, isStarting: boolean): HudConnKind => {
	const kind = connKind(err);
	return isStarting && !STEADY.has(kind) ? "connecting" : kind;
};

// A tool's text as JSON; anything else (such as Claude Code's size notice) is thrown as its first line.
export function parseReply(text: string) {
	try {
		return JSON.parse(text);
	} catch {
		throw new Error(clean(text.replace(/\n[\s\S]*/, "")) || "empty reply");
	}
}

// claude-haiku-5-5 → haiku 5.5
export const shortModel = (m: string) =>
	m.replace(/^claude-([a-z]+)-(\d+)-(\d+).*$/, "$1 $2.$3");

export const kTokens = (n: number) =>
	n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

export function since(startedAt: number, now = Date.now()): string {
	const s = Math.max(0, Math.round((now - startedAt) / 1000));
	return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

const openChildren = (n: RawNode) =>
	(n.children ?? []).filter((c) => c.status !== "completed");

// How many ready (in-progress) UAT checks a node waits on, when they are all its open children.
export function awaitingUat(n: RawNode): number | undefined {
	if (isUat(n)) return undefined;
	const open = openChildren(n);
	const ready = open.filter((c) => isUat(c) && c.status === "in-progress");
	return open.length > 0 && ready.length === open.length
		? ready.length
		: undefined;
}

// In-progress non-UAT nodes, and how many of them only wait on UAT.
export function workCounts(nodes: HudNode[]) {
	const active = nodes.filter((n) => n.status === "in-progress" && !isUat(n));
	const awaiting = active.filter((n) => n.awaitingUat).length;
	return { active, working: active.length - awaiting, awaiting };
}

function toHudNode(n: RawNode, depth: number): HudNode {
	const priority = n.metadata?.priority;
	const children = n.children ?? [];
	return {
		id: n.id,
		title: clean(n.title),
		status: n.status,
		depth,
		type: n.type,
		notes: n.notes ? cleanNotes(n.notes) : undefined,
		priority: typeof priority === "string" ? priority : undefined,
		awaitingUat: awaitingUat(n),
		done: children.filter((c) => c.status === "completed").length,
		total: children.length,
	};
}

// The tree in reading order, each node with its depth.
// The pane's title: the root node's title when the roadmap has a single root
// (what the user sees and renames on the canvas), else the document's own title.
export function roadmapTitle(nodes: RawNode[], docTitle: unknown): string {
	const [root, ...rest] = nodes;
	if (root && rest.length === 0) return clean(root.title);
	return clean(String(docTitle ?? ""));
}

export function flatten(list: RawNode[], depth = 0): HudNode[] {
	return list.flatMap((n) => [
		toHudNode(n, depth),
		...flatten(n.children ?? [], depth + 1),
	]);
}

// The findNodes filters for the UAT items the pane draws notes for: each spelling of the type
// (findNodes matches it exactly) with each status shown. Accepted UATs are left out: their notes
// add up past Claude Code's MCP output limit on a long roadmap, and the pane never draws them.
export function uatQueries(nodes: HudNode[]) {
	const queries = new Map<string, { type: string; status: string }>();
	for (const n of nodes.filter((n) => isReadyUat(n) || isFixingUat(n))) {
		const type = n.type ?? "";
		queries.set(`${type}:${n.status}`, { type, status: n.status });
	}
	return [...queries.values()];
}

// findNodes results as notes by node id.
export const notesById = (found: RawNode[]): Record<string, string> =>
	Object.fromEntries(found.flatMap((n) => (n.notes ? [[n.id, n.notes]] : [])));

// Notes fetched apart from the tree, merged in by node id.
export function withNotes(
	nodes: HudNode[],
	notes: Record<string, string>,
): HudNode[] {
	return nodes.map((n) => {
		const s = notes[n.id];
		return s ? { ...n, notes: cleanNotes(s) } : n;
	});
}

const ARG_KEYS = [
	"command",
	"description",
	"file_path",
	"pattern",
	"url",
	"nodeId",
];

const toolName = (tool: string) =>
	tool.startsWith("mcp__") ? (tool.split("__").pop() ?? tool) : tool;

const argText = (key: string, arg: string) =>
	key === "file_path" ? (arg.split("/").pop() ?? arg) : arg.split("\n")[0];

// One line for what a tool call is doing: `Bash bun test`, `Read register.tsx`, `updateNodeStatus hud-w1`.
export function describeAction(
	e: { tool: string } & Record<string, unknown>,
): string {
	const key = ARG_KEYS.find((k) => typeof e[k] === "string");
	if (!key) return clean(toolName(e.tool));
	return clean(`${toolName(e.tool)} ${argText(key, String(e[key]))}`);
}
