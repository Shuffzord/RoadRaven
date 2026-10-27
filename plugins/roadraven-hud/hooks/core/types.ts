// GENERATED from packages/hud-core/src/types.ts by scripts/sync-hud-core.ts — do not edit.
// The HUD's plain data types, shared by the Claude Code mod and the Pi pane.

export type HudAgent = {
	id: string;
	label: string;
	type: string;
	model: string;
	effort: string;
	startedAt: number;
	tokens?: number;
	isDone: boolean;
};

export type HudNode = {
	id: string;
	title: string;
	status: string;
	depth: number;
	type?: string;
	notes?: string;
	priority?: string;
	awaitingUat?: number;
	// Direct children, and how many of them are completed.
	done?: number;
	total?: number;
};

// Read from Claude Code settings at session start: still under reduced motion or a screen reader.
export type HudMotion = { still: boolean };

export type HudSent = { count: number; at: number; isAwake: boolean };

export type HudConnKind =
	| "connecting"
	| "offline"
	| "noFile"
	| "tooLarge"
	| "other";
export type HudError = { kind: HudConnKind; detail: string };

// UAT notes as last fetched, for the `filePath@revision` they were fetched at (null: fetch again).
export type HudUatNotes = {
	sig: string | null;
	notes: Record<string, string>;
	isFailing: boolean;
};

// One refresh at a time: "again" when another was asked for while one ran.
export type HudRefresh = "idle" | "running" | "again";

export type HudSnapshot = { title: string; nodes: HudNode[] };

// What a pane draws besides the palette, on every surface: the tree, the agents on it, the
// user's UAT marks and notes, and what is open or on its way.
export type HudPaneData = {
	snap: HudSnapshot;
	who: Record<string, HudAgent>;
	owner: Record<string, string>;
	act: Record<string, string>;
	decided: Record<string, "pass" | "fail">;
	noteText: string;
	itemText: Record<string, string>;
	backlogOpen: boolean;
	notesOpen: Record<string, true>;
	lastSent: HudSent | null;
	sending: boolean;
	confirmId: string;
	starts: Record<string, true>;
};

export type HudPalette = {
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
