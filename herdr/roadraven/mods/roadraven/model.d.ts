// Types for model.js, for the repo's typed test (Herdr does not load .d.ts files).

export type Category = "open" | "active" | "waiting" | "done";
export type Decision = "pass" | "fail";
export type StatusEntry = { id: string; label?: string; color?: string; category?: string };
export type GitLink = { repo?: string; branch?: string; pr?: number; head?: string };
export type RawNode = {
	id: string;
	title: string;
	status: string;
	type?: string;
	notes?: string;
	metadata?: Record<string, unknown>;
	git?: GitLink;
	children?: RawNode[];
};
export type Item = {
	id: string;
	title: string;
	status: string;
	category: Category;
	depth: number;
	type?: string;
	notes?: string;
	priority?: string;
	awaitingUat?: number;
	done: number;
	total: number;
	parentId: string | null;
	branch?: string;
};
export type Palette = {
	name: string;
	bg: string;
	accent: string;
	onAccent: string;
	primary: string;
	secondary: string;
	tertiary: string;
	border: string;
	notStarted: string;
	inProgress: string;
	completed: string;
	blocked: string;
};
export type ThemeFile = {
	meta?: { name?: string; mode?: string; description?: string };
	colors: Record<string, string | undefined>;
	fonts?: Record<string, string>;
};
export type Sections = {
	active: Item[];
	waiting: Item[];
	uat: Item[];
	fixing: Item[];
	notYet: number;
	backlog: Item[];
};
export type AgentLike = {
	address: string;
	pane?: string;
	status: string;
	focused?: boolean;
	since?: number | null;
	title?: string;
	pane_name?: string | null;
	app?: string | null;
	program?: { name?: string };
};
export type TerminalLike = { address: string; labels?: Record<string, string> };
export type PaneLike = { pane: string; terminal: string | null; branch: string | null; cwd?: string | null };
export type Tie = { address: string; itemId: string | null; via: "label" | "branch" | null };
export type Update = { nodeId: string; status?: string; metadata?: Record<string, unknown> };
export type SendPlan = { updates: Update[]; items: Item[]; skipped: Item[]; ids: Record<Decision, string> };
export type Target = { address: string; name: string; via: "tie" | "chosen" | "focused" | "first" };
export type KnownAgent = { name: string; run: string[]; installed: boolean; key?: string };
export type View = {
	title: string;
	items: Item[];
	sections: Sections;
	counts: string;
	ties: Tie[];
	onItem: Map<string, string[]>;
	agents: Map<string, AgentLike>;
	byId: Map<string, Item>;
};
export type Ui = {
	decided: Record<string, Decision>;
	notesOpen: Record<string, boolean>;
	backlogOpen: boolean;
	confirmId: string;
	starting: Record<string, boolean>;
	sent?: boolean;
};
type RowBase = { key: string; h: number };
export type Row = RowBase &
	(
		| { kind: "pill"; label: string; count: number; toggle?: string }
		| { kind: "quiet"; text: string }
		| { kind: "active" | "waiting" | "progress" | "fixing" | "failure" | "confirm"; item: Item }
		| { kind: "unowned"; item: Item; text: string }
		| { kind: "agent"; address: string; item?: Item; loose?: boolean }
		| { kind: "uat" | "choices" | "itemNote"; item: Item; choice?: Decision }
		| { kind: "notes"; item: Item; open: boolean }
		| { kind: "backlog"; item: Item; busy: boolean }
		| { kind: "sendNote" | "send" | "sent" | "end" }
	);

export const STATUS_CATEGORIES: readonly Category[];
export const AMBER: Palette;
export const NODE_LABEL: string;
export const FILE_LABEL: string;
export const ROW: Record<string, number>;
export const CHOICE: Record<Decision, { label: string; ink: keyof Palette; category: Category; word: string; placeholder: string }>;
export function categoryOf(statuses: readonly StatusEntry[], id: string): Category;
export function defaultStatusFor(statuses: readonly StatusEntry[], category: Category): string;
export function toPalette(t: ThemeFile): Palette;
export function themeIdOf(settingsText: string): string | undefined;
export function themePaths(modDir: string, dataDir: string, id: string): string[];
export function isMonospaceTheme(t: ThemeFile): boolean;
export function pickFont(t: ThemeFile, fonts: readonly string[], terminalFont: string | undefined): string | null;
export function dataDirPath(platform: string, home: string, xdgConfigHome?: string): string;
export function clean(s: unknown): string;
export function cleanNotes(s: string): string;
export function lastFailure(notes?: string): { date: string; reason: string } | undefined;
export function isUat(n: { type?: string }): boolean;
export function isReadyUat(n: Item): boolean;
export function isFixingUat(n: Item): boolean;
export function isWaitingNode(n: Item): boolean;
export function flatten(nodes: RawNode[], statuses: readonly StatusEntry[]): Item[];
export function roadmapTitle(nodes: RawNode[], docTitle: unknown): string;
export function workCounts(items: Item[]): { active: Item[]; working: number; awaiting: number };
export function sections(items: Item[]): Sections;
export function countsLine(items: Item[]): string;
export function progressLabel(done: number, total: number): string;
export function hasMoreNotes(notes: string): boolean;
export function q(s: string): string;
export function framed(text: string): string;
export function isOpen(items: Item[], id: string): boolean;
export function uatNoteLine(d: Decision, why: string): string;
export function decisionLine(n: Item, d: Decision, why: string | undefined): string;
export function skippedLine(n: Item): string;
export function sendPlan(marked: Item[], chosen: Partial<Record<string, Decision>>, items: Item[], statuses: readonly StatusEntry[]): SendPlan;
export function reviewedText(plan: SendPlan, lines: string[]): string;
export function skippedToast(plan: SendPlan): string;
export function brief(n: Item): string;
export function uatToast(fresh: Item[]): string;
export function goneToast(n: Item): string;
export function nextPlan(items: Item[], id: string): { updates: Update[] };
export function runTabName(n: Item): string;
export function folderOf(filePath: unknown): string | null;
export function tieAgents(agents: AgentLike[], items: Item[], terminals: TerminalLike[], panes: PaneLike[], filePath?: string | null): Tie[];
export function mayTell(agent: AgentLike | undefined): boolean;
export function newTerminalOfTab(o: {
	before: Set<string>;
	terminals: TerminalLike[];
	panes: { pane: string; terminal: string | null; tab: string }[];
	spaces: { tabs: { id: string; name: string }[] }[];
	tabName: string;
}): string | null;
export function agentName(a: Partial<AgentLike> | undefined): string;
export function agentLine(a: Partial<AgentLike>, now: number): { label: string; meta: string; doing: string };
export function sendTarget(o: { decided: string[]; items: Item[]; ties: Tie[]; agents: AgentLike[]; chosen: string | null }): Target | null;
export function runAgent(agentProp: unknown, known: KnownAgent[] | undefined): { argv: string[]; name: string } | null;
export function buildView(o: {
	roadmap: { title?: unknown; nodes: RawNode[] };
	statusConfig: readonly StatusEntry[];
	agents: AgentLike[];
	terminals: TerminalLike[];
	panes: PaneLike[];
	filePath?: string | null;
}): View;
export function panelRows(view: View, ui: Ui): Row[];
export function retryDelay(failures: number): number;

export type Role = "toggle" | "panel";
export const PANEL_NODE_ID: "roadraven";
export const TOGGLE_NODE_ID: "roadraven-toggle";
export const PANEL_NODE: {
	id: "roadraven";
	type: "block";
	content: { mod: "roadraven"; props: { role: "panel" } };
	size: { px: number };
	min: number;
	max: number;
};
export const TOGGLE_NODE: {
	id: "roadraven-toggle";
	type: "block";
	content: { mod: "roadraven"; props: { role: "toggle" } };
	size: { px: number };
};
export function roleOf(props: unknown): Role | null;
export function nodeState(node: unknown, id: string): "shown" | "hidden" | "absent";
