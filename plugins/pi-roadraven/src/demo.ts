// Phase 1 stub data: the demo roadmap read from disk instead of the Event API, plus agents made up
// to stand in for what the Claude Code HUD learns from `agent.spawn`. Phase 5 replaces this file.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	flatten,
	type RawNode,
	roadmapTitle,
} from "@roadraven/hud-core/roadmap";
import { AMBER, type ThemeFile, toPalette } from "@roadraven/hud-core/theme";
import type { HudAgent, HudError, HudPalette } from "@roadraven/hud-core/types";
import type { PaneData } from "./pane";

// The build copies themes/ and fixtures/ beside dist/index.js; run from source (pi -e src/index.ts)
// they are read from the repo.
const here = dirname(fileURLToPath(import.meta.url));
const bundled = existsSync(join(here, "themes"));
const FIXTURE = join(
	here,
	bundled ? "fixtures" : "../fixtures",
	"hud-demo.roadmap.json",
);
export const THEMES = bundled
	? join(here, "themes")
	: join(here, "../../roadraven-hud/themes");

export const THEME_NAMES = [
	"amber",
	"dark",
	"light",
	"moss",
	"paper",
	"slate",
	"contrast",
	"high-contrast",
];

export function loadPalette(name: string): HudPalette {
	if (!THEME_NAMES.includes(name)) return AMBER;
	const file = JSON.parse(
		readFileSync(join(THEMES, `${name}.json`), "utf8"),
	) as ThemeFile;
	return toPalette(file);
}

const MIN = 60_000;

function demoAgents(now: number): Record<string, HudAgent> {
	return {
		builder: {
			id: "builder",
			label: "pane-builder",
			type: "general-purpose",
			model: "claude-sonnet-5-5",
			effort: "high",
			startedAt: now - 4 * MIN - 12_000,
			isDone: false,
		},
		mover: {
			id: "mover",
			label: "core-mover",
			type: "general-purpose",
			model: "claude-haiku-5-5",
			effort: "medium",
			startedAt: now - 11 * MIN,
			tokens: 48_200,
			isDone: true,
		},
		scout: {
			id: "scout",
			label: "explorer",
			type: "Explore",
			model: "claude-haiku-5-5",
			effort: "low",
			startedAt: now - 40_000,
			isDone: false,
		},
	};
}

export const DEMO_STATES = [
	"normal",
	"connecting",
	"offline",
	"noFile",
	"tooLarge",
	"other",
	"empty",
] as const;
export type DemoState = (typeof DEMO_STATES)[number];

export const demoError = (state: DemoState): HudError | null =>
	state === "normal" || state === "empty"
		? null
		: { kind: state, detail: "Error (internal): socket hang up" };

export function demoData(state: DemoState, now = Date.now()): PaneData {
	const doc = JSON.parse(readFileSync(FIXTURE, "utf8")) as {
		title: string;
		nodes: RawNode[];
	};
	const isEmpty = state === "empty";
	return {
		snap: {
			title: roadmapTitle(doc.nodes, doc.title),
			nodes: isEmpty ? [] : flatten(doc.nodes),
		},
		who: isEmpty ? {} : demoAgents(now),
		owner: isEmpty
			? {}
			: { "pi-stub": "builder", "pi-uat": "mover", "pi-hud": "main" },
		act: { builder: "Edit pane.ts", scout: "Grep setWidget" },
		decided: {},
		noteText: "",
		itemText: {},
		backlogOpen: true,
		notesOpen: {},
		lastSent: null,
		sending: false,
		confirmId: "",
		starts: {},
		error: demoError(state),
	};
}
