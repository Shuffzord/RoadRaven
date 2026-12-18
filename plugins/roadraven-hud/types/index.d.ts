export type HudAgent = {
	id: string;
	label: string;
	type: string;
	model: string;
	effort: string;
	startedAt: number;
	tokens?: number;
	isDone: boolean;
	// Set when the brief says `RoadRaven node: none (<reason>)`: the reason ("" when none given).
	noNode?: string;
};

// A status's category (D-1): the pane asks this, never the status id.
export type HudCategory = "open" | "active" | "waiting" | "done";

export type HudNode = {
	id: string;
	title: string;
	status: string;
	category: HudCategory;
	depth: number;
	type?: string;
	notes?: string;
	priority?: string;
	awaitingUat?: number;
	// Direct children, and how many of them are in a done status.
	done?: number;
	total?: number;
};

// One run of an agent, from its spawn or resume: the nodes it wrote a status or notes to, and
// whether the orchestrator was told it ended with its node untouched.
export type HudRun = { wrote: string[]; isReported: boolean };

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

declare module "claude-code" {
	interface PluginState {
		"roadraven-hud": {
			agents: Record<string, HudAgent>;
			owners: Record<string, string>;
			activity: Record<string, string>;
			snapshot: HudSnapshot;
			error: HudError | null;
			startedAt: number;
			palette: HudPalette;
			decisions: Record<string, "pass" | "fail">;
			note: string;
			itemNotes: Record<string, string>;
			showBacklog: boolean;
			seenUat: string[];
			openNotes: Record<string, true>;
			sent: HudSent | null;
			roadmapPath: string;
			elsewhere: string;
			isSending: boolean;
			confirmRun: string;
			runNotes: string;
			starting: Record<string, true>;
			autoOpened: boolean;
			offlineSince: number;
			lastTry: number;
			uatNotes: HudUatNotes;
			refreshing: HudRefresh;
			seenRevision: string;
			motion: HudMotion;
			runs: Record<string, HudRun>;
		};
	}
}
