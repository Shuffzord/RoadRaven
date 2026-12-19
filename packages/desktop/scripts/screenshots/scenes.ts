import type { LayoutKnobs } from "../../src/mainview/lib/layoutKnobs";
import {
	LOGO_FX_VARIANT,
	type LogoFxVariant,
} from "../../src/mainview/lib/logoFx/constants";
import { RR_086_EVENTS } from "./fixtures/eventLog";
import type { FixtureId } from "./fixtures/index";

/** One row of a scene's event log; `node` is a node id or fixture anchor. */
export interface SceneEvent {
	node: string;
	status: string;
	source: string;
	/** How long before the capture the event arrived, in seconds. */
	agoSec: number;
	meta?: Record<string, unknown>;
}

/**
 * One capture scene, as data. `subtreeRoot`, `selectedNode`, `focal` and each
 * `collapsed` entry are a literal node id or an anchor name from
 * `BuiltFixture.anchors` (anchor wins).
 */
export interface ScenePreset {
	id: string;
	title: string;
	fixture: FixtureId;
	subtreeRoot?: string;
	layout: "TB" | "LR";
	/** Collapse the nodes at this depth; omitted (with `collapsed`) = expand all. */
	collapseDepth?: number;
	/** Collapse exactly these nodes; never set together with `collapseDepth`. */
	collapsed?: readonly string[];
	/** Per-file layout knobs set on load; omitted keys keep `KNOB_DEFAULTS`. */
	knobs?: Partial<LayoutKnobs>;
	/** Selecting a node opens the detail panel; omitted = panel closed. */
	selectedNode?: string;
	viewport: { width: number; height: number };
	/** The card promo crops keep in frame (`object-position`); unused by the capture. */
	focal?: string;
	/** `"none"` = zero plugin badges; a list = each plugin id has >= 1 badge. */
	attribution: "none" | readonly string[];
	/**
	 * Play a logo effect and freeze it `atMs` into its run before the shot;
	 * omitted = motion stays reduced and no effect layer is ever on screen.
	 */
	logoFx?: { variant: LogoFxVariant; atMs: number };
	/** Open the event log drawer at this height with these rows; omitted = closed, Event API off. */
	eventLog?: { heightPx: number; events: readonly SceneEvent[] };
	/** Right-click this node and open Change Status before the shot, so the status list is in frame. */
	statusMenuOn?: string;
}

const VIEWPORT = { width: 1600, height: 1200 } as const;
const AGENTS = ["claude-code", "github-actions"] as const;

export const SCENES: readonly ScenePreset[] = [
	{
		id: "rr-timeline",
		title: "RoadRaven 0.8 — timeline",
		fixture: "roadraven",
		layout: "TB",
		collapsed: ["v0-8-0", "v0-8-1", "v0-8-2", "v0-8-3", "v0-8-4", "v0-8-5"],
		knobs: { siblingGap: 1.0, depthGap: 2.0 },
		focal: "current",
		viewport: { width: 1920, height: 900 },
		attribution: AGENTS,
	},
	{
		id: "rr-detail",
		title: "RoadRaven 0.8.6 — in flight",
		fixture: "roadraven",
		subtreeRoot: "current",
		layout: "LR",
		selectedNode: "currentPhase",
		focal: "currentPhase",
		viewport: VIEWPORT,
		attribution: AGENTS,
	},
	{
		id: "cfa-overview",
		title: "CFA Level I",
		fixture: "cfa",
		layout: "LR",
		collapseDepth: 1,
		focal: "10000000-0000-4000-8000-000000000000",
		viewport: VIEWPORT,
		attribution: "none",
	},
	{
		id: "rr-fx-circuit",
		title: "RoadRaven 0.8.6 — circuit pulse",
		fixture: "roadraven",
		subtreeRoot: "current",
		layout: "LR",
		focal: "currentPhase",
		viewport: VIEWPORT,
		attribution: AGENTS,
		logoFx: { variant: LOGO_FX_VARIANT.CIRCUIT_PULSE, atMs: 1100 },
	},
	{
		id: "rr-fx-aurora",
		title: "RoadRaven 0.8.6 — status aurora",
		fixture: "roadraven",
		subtreeRoot: "current",
		layout: "LR",
		focal: "currentPhase",
		viewport: VIEWPORT,
		attribution: AGENTS,
		logoFx: { variant: LOGO_FX_VARIANT.STATUS_AURORA, atMs: 1500 },
	},
	{
		id: "rr-events",
		title: "RoadRaven 0.8.6 — live event log",
		fixture: "roadraven",
		subtreeRoot: "current",
		layout: "TB",
		focal: "currentPhase",
		viewport: VIEWPORT,
		attribution: AGENTS,
		eventLog: { heightPx: 400, events: RR_086_EVENTS },
	},
	{
		id: "sdlc-flow",
		title: "Storefront 3.1 — delivery flow as statuses",
		fixture: "sdlc",
		layout: "LR",
		selectedNode: "express-checkout",
		focal: "express-checkout",
		statusMenuOn: "express-checkout",
		viewport: { width: 1920, height: 1200 },
		attribution: AGENTS,
	},
];

export const SCENE_IDS: readonly string[] = SCENES.map((scene) => scene.id);

export function getScene(id: string): ScenePreset {
	const scene = SCENES.find((candidate) => candidate.id === id);
	if (!scene) throw new Error(`Unknown scene '${id}'`);
	return scene;
}
