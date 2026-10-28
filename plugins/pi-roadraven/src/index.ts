/**
 * RoadRaven pane for Pi.
 *
 * Draws the Claude Code HUD's pane on the roadmap open in the RoadRaven app and follows it live
 * (src/live.ts); it opens by itself the first time the app answers with a roadmap. The demo
 * roadmap in fixtures/ stays one command away. Send, Next and "Show in app" write to RoadRaven and
 * hand off to the agent as the HUD does (src/actions.ts); on the demo roadmap they only say what
 * they would do. Run → Start agent starts a one-off `pi` sub-process on the node (src/run.ts); on
 * the demo roadmap it draws a made-up agent. The agent gets RoadRaven's tools through the `roadraven`
 * MCP server registered here, exposed directly so their tool events reach the pane.
 *
 *   pi -e plugins/pi-roadraven/src/index.ts [--rr-pane overlay|widget] [--rr-theme follow-app]
 *        [--rr-spinner raven] [--rr-still] [--rr-demo]
 *
 *   alt+r                    focus the pane (esc gives the keyboard back to the editor)
 *   /roadraven               show or hide the pane
 *   /roadraven-demo <state>  live, normal, connecting, offline, noFile, tooLarge, other, empty
 *   /roadraven-theme <name>  follow-app, amber, dark, light, moss, paper, slate, contrast, high-contrast
 */
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { OverlayHandle, TUI } from "@earendil-works/pi-tui";
import { CHOICE, type Decision } from "@roadraven/hud-core/plan";
import { ravenWord } from "@roadraven/hud-core/spinner";
import { AMBER } from "@roadraven/hud-core/theme";
import type { HudPalette } from "@roadraven/hud-core/types";
import { type Actions, createActions } from "./actions";
import { createThemeReader, FOLLOW_APP } from "./appTheme";
import { createRoadRavenClient } from "./client";
import { DEMO_STATES, type DemoState, demoData, THEME_NAMES } from "./demo";
import { createLive, type Live, liveData, statusLine } from "./live";
import {
	isBusy,
	type PaneActions,
	type PaneData,
	RoadRavenPane,
	sections,
	toggleNext,
} from "./pane";
import { createRuns, type Runs } from "./run";
import { MCP_PIN } from "./version";

const KEY = "roadraven";
const SIDE_MIN_COLUMNS = 100;
const LIVE = "live";
const THEME_CHOICES = [FOLLOW_APP, ...THEME_NAMES];

const rows = (share: number) =>
	Math.max(8, Math.floor((process.stdout.rows || 40) * share));

// RoadRaven's MCP server, pinned like the Claude Code plugin's .mcp.json. `direct` declares its
// tools to the model as mcp__roadraven__*, which the pane's attribution reads (codemode hides them).
// A `roadraven` server in the user's mcp.json takes precedence over this registration.
export const MCP_SERVER = {
	command: "npx",
	args: ["-y", MCP_PIN],
	env: { ROADRAVEN_MCP_INSTALL: "npm" },
	exposure: "direct" as const,
};

// Not saved by Pi: registered on every load. A Pi without the API, or one that refuses the name
// (another extension holds it), still gets the pane; the agent then lacks RoadRaven's tools.
function registerMcp(pi: ExtensionAPI) {
	if (typeof pi.registerMcpServer !== "function") return;
	try {
		pi.registerMcpServer("roadraven", MCP_SERVER);
	} catch {
		// the pane works without it
	}
}

export default function (pi: ExtensionAPI) {
	registerMcp(pi);
	pi.registerFlag("rr-pane", {
		description:
			"RoadRaven pane container: overlay (right side) or widget (above the editor)",
		type: "string",
		default: "overlay",
	});
	pi.registerFlag("rr-theme", {
		description: `RoadRaven pane theme: ${THEME_CHOICES.join(", ")}`,
		type: "string",
		default: FOLLOW_APP,
	});
	pi.registerFlag("rr-spinner", {
		description:
			"raven swaps the working message for a raven verb and the active node",
		type: "string",
		default: "classic",
	});
	pi.registerFlag("rr-still", {
		description: "Draw the raven mark still (reduced motion)",
		type: "boolean",
		default: false,
	});
	pi.registerFlag("rr-demo", {
		description:
			"Start on the demo roadmap instead of the one open in RoadRaven",
		type: "boolean",
		default: false,
	});

	let data: PaneData = liveData();
	let palette: HudPalette = AMBER;
	let readTheme = createThemeReader(String(pi.getFlag("rr-theme")));
	let live: Live | undefined;
	// The writes: there while live, none on the demo roadmap.
	let acts: Actions | undefined;
	let runs: Runs | undefined;
	let pane: RoadRavenPane | undefined;
	let handle: OverlayHandle | undefined;
	let closeOverlay: (() => void) | undefined;
	let isShown = false;
	const isWidget = () => pi.getFlag("rr-pane") === "widget";
	const still = () => pi.getFlag("rr-still") === true;

	const findTitle = (id: string) =>
		data.snap.nodes.find((n) => n.id === id)?.title ?? id;

	function refreshStatus(ctx: ExtensionContext) {
		ctx.ui.setStatus(KEY, statusLine(data));
	}

	// Asks for text with the pane's keyboard handed back, then returns it to the pane.
	async function ask(ctx: ExtensionContext, title: string, hint: string) {
		handle?.unfocus();
		const text = await ctx.ui.input(title, hint);
		focus(ctx);
		return text;
	}

	function actions(ctx: ExtensionContext): PaneActions {
		return {
			async editItemNote(id: string, d: Decision) {
				const text = await ask(
					ctx,
					findTitle(id),
					data.itemText[id] || CHOICE[d].placeholder,
				);
				if (text !== undefined)
					pane?.update((s) => {
						s.itemText[id] = text;
					});
			},
			async editNote() {
				const text = await ask(
					ctx,
					"Note for the orchestrator",
					data.noteText || "optional",
				);
				if (text !== undefined)
					pane?.update((s) => {
						s.noteText = text;
					});
			},
			send: () => (acts ? void acts.send() : send(ctx)),
			start: (id) => (runs ? void runs.start(id) : start(ctx, id)),
			run: (id) => void runs?.ask(id),
			next: (id) =>
				acts ? void acts.next(id) : apply(ctx, (d) => toggleNext(d, id)),
			goTo: (id) =>
				acts
					? void acts.goTo(id)
					: ctx.ui.notify(
							`RoadRaven stub · would show "${findTitle(id)}" in the app`,
							"info",
						),
			retry: () => (live ? void live.retry() : setDemo(ctx, "normal")),
			unfocus: () => unfocus(),
			changed: () => refreshStatus(ctx),
		};
	}

	// The demo roadmap's Send: the decided items leave the UAT list as if written, and nothing is sent.
	function send(ctx: ExtensionContext) {
		const ids = Object.keys(data.decided);
		if (ids.length === 0)
			return ctx.ui.notify(
				"RoadRaven · mark Pass or Fail on an item first",
				"warning",
			);
		pane?.update((s) => {
			s.snap.nodes = s.snap.nodes.map((n) => {
				const d = s.decided[n.id];
				return d ? { ...n, status: CHOICE[d].status } : n;
			});
			s.lastSent = { count: ids.length, at: Date.now(), isAwake: false };
			s.decided = {};
			s.itemText = {};
			s.noteText = "";
		});
		ctx.ui.notify(
			`RoadRaven stub · would write ${ids.length} UAT status(es), append notes and prompt the agent`,
			"info",
		);
	}

	// Stub of Run: a made-up agent on the node, so the pane shows it running.
	function start(ctx: ExtensionContext, id: string) {
		if (isBusy(data, id)) return;
		const agentId = `run-${id}`;
		pane?.update((s) => {
			s.confirmId = "";
			s.starts[id] = true;
			s.owner[id] = agentId;
			s.who[agentId] = {
				id: agentId,
				label: "pi run",
				type: "pi",
				model: "claude-sonnet-5-5",
				effort: "medium",
				startedAt: Date.now(),
				isDone: false,
			};
			s.snap.nodes = s.snap.nodes.map((n) =>
				n.id === id ? { ...n, status: "in-progress" } : n,
			);
		});
		ctx.ui.notify(
			`RoadRaven stub · would start a pi sub-process on "${findTitle(id)}"`,
			"info",
		);
	}

	function makePane(tui: TUI, ctx: ExtensionContext, share: number) {
		return new RoadRavenPane(tui, data, palette, actions(ctx), {
			still: still(),
			maxRows: () => rows(share),
		});
	}

	// Right-side overlay that never takes the keyboard until alt+r, like the HUD's side pane.
	function openOverlay(ctx: ExtensionContext) {
		void ctx.ui.custom<void>(
			(tui, _theme, _kb, done) => {
				closeOverlay = () => done();
				pane = makePane(tui, ctx, 0.9);
				return pane;
			},
			{
				overlay: true,
				overlayOptions: {
					anchor: "right-center",
					width: "40%",
					minWidth: 46,
					maxHeight: "90%",
					margin: { right: 0 },
					nonCapturing: true,
					visible: (w) => w >= SIDE_MIN_COLUMNS,
				},
				onHandle: (h) => {
					handle = h;
				},
			},
		);
	}

	function openWidget(ctx: ExtensionContext) {
		ctx.ui.setWidget(
			KEY,
			(tui) => {
				pane = makePane(tui, ctx, 0.45);
				return pane;
			},
			{ placement: "aboveEditor" },
		);
	}

	function show(ctx: ExtensionContext) {
		isShown = true;
		if (isWidget()) return openWidget(ctx);
		if (handle) return handle.setHidden(false);
		openOverlay(ctx);
	}

	function hide(ctx: ExtensionContext) {
		isShown = false;
		unfocus();
		if (isWidget()) return ctx.ui.setWidget(KEY, undefined);
		handle?.setHidden(true);
	}

	function focus(ctx: ExtensionContext) {
		if (!isShown) show(ctx);
		if (isWidget()) return focusWidget(ctx);
		handle?.focus();
		pane?.setFocused(true);
	}

	// A widget gets no keyboard: focusing it opens the same pane, on the same data, as an overlay.
	function focusWidget(ctx: ExtensionContext) {
		if (closeOverlay) return;
		void ctx.ui
			.custom<void>(
				(tui, _theme, _kb, done) => {
					closeOverlay = () => done();
					const focused = makePane(tui, ctx, 0.85);
					focused.setFocused(true);
					return focused;
				},
				{
					overlay: true,
					overlayOptions: { anchor: "center", width: "80%", maxHeight: "90%" },
				},
			)
			.then(() => {
				closeOverlay = undefined;
				pane?.setFocused(false);
			});
	}

	function unfocus() {
		pane?.setFocused(false);
		if (isWidget()) return closeOverlay?.();
		handle?.unfocus();
	}

	// Changes the data in place while a pane draws it, so its cursor and the user's marks stay.
	function apply(ctx: ExtensionContext, fn: (d: PaneData) => void) {
		if (pane) return pane.update(fn);
		fn(data);
		refreshStatus(ctx);
	}

	function setData(ctx: ExtensionContext, next: PaneData) {
		if (pane) return pane.update((s) => Object.assign(s, next));
		data = next;
		refreshStatus(ctx);
	}

	function setDemo(ctx: ExtensionContext, state: DemoState) {
		setData(ctx, demoData(state));
	}

	// The follow-app theme is re-read only when the app's files changed (see appTheme.ts).
	function syncTheme() {
		const next = readTheme();
		if (next === palette) return;
		palette = next;
		pane?.update(() => {
			if (pane) pane.palette = palette;
		});
	}

	// The client lives from here to stopLive: nothing is opened at import time.
	function startLive(ctx: ExtensionContext) {
		setData(ctx, liveData());
		const client = createRoadRavenClient({ source: "pi-roadraven" });
		const started = createLive({
			client,
			host: {
				apply: (fn) => apply(ctx, fn),
				notify: (text) => ctx.ui.notify(text, "info"),
				open: () => {
					if (!isShown) show(ctx);
				},
			},
			syncTheme,
		});
		live = started;
		acts = createActions({
			client,
			pi,
			isIdle: () => ctx.isIdle(),
			data: () => data,
			apply: (fn) => apply(ctx, fn),
			notify: (text, level) => ctx.ui.notify(text, level),
			refresh: () => started.refresh(),
		});
		runs = createRuns({
			client,
			pi,
			data: () => data,
			apply: (fn) => apply(ctx, fn),
			notify: (text, level) => ctx.ui.notify(text, level),
			refresh: () => started.refresh(),
			session: () => ({
				cwd: ctx.cwd,
				model: ctx.model,
				thinking: ctx.thinkingLevel,
			}),
		});
		void started.start();
	}

	async function stopLive() {
		const was = live;
		live = undefined;
		acts = undefined;
		// Its sub-agents end with it: they report through this live roadmap's pane.
		runs?.stop();
		runs = undefined;
		await was?.stop();
	}

	// The opt-in raven working message: a verb per phase of the turn and the node being worked on.
	function spin(ctx: ExtensionContext, mode: string) {
		if (pi.getFlag("rr-spinner") !== "raven") return;
		const node = sections(data).active.find(
			(n) => data.owner[n.id] && isBusy(data, n.id),
		);
		ctx.ui.setWorkingMessage(
			`${ravenWord(mode)}… · RR${node ? ` ▸ ${node.title}` : ""}`,
		);
	}

	pi.on("session_start", async (_e, ctx) => {
		if (ctx.mode !== "tui") return;
		syncTheme();
		if (pi.getFlag("rr-demo") !== true) return startLive(ctx);
		setDemo(ctx, "normal");
		show(ctx);
	});

	pi.on("session_shutdown", async () => {
		await stopLive();
		closeOverlay?.();
		closeOverlay = undefined;
		pane?.dispose();
		pane = undefined;
		handle = undefined;
	});

	pi.on("agent_start", async (_e, ctx) => spin(ctx, "requesting"));
	pi.on("turn_start", async (_e, ctx) => spin(ctx, "thinking"));
	pi.on("tool_execution_start", async (e, ctx) => {
		live?.toolStart(e.toolName, e.args);
		spin(ctx, "tool-use");
	});
	// A RoadRaven call just changed the roadmap: draw it now rather than at the next poll.
	pi.on("tool_execution_end", async (e) => {
		await live?.toolEnd(e.toolName);
	});
	pi.on("agent_end", async () => live?.agentEnd());

	pi.registerShortcut("alt+r", {
		description: "Focus the RoadRaven pane",
		handler: (ctx) => focus(ctx),
	});

	pi.registerCommand("roadraven", {
		description: "Show or hide the RoadRaven pane",
		handler: async (_args, ctx) => (isShown ? hide(ctx) : show(ctx)),
	});

	pi.registerCommand("roadraven-demo", {
		description: `Switch to demo data, or back to ${LIVE}: ${[LIVE, ...DEMO_STATES].join(", ")}`,
		handler: async (args, ctx) => {
			const state = args.trim();
			if (state === LIVE) return live ? undefined : startLive(ctx);
			if (!DEMO_STATES.includes(state as DemoState))
				return ctx.ui.notify(
					`Pick one of: ${[LIVE, ...DEMO_STATES].join(", ")}`,
					"warning",
				);
			await stopLive();
			setDemo(ctx, state as DemoState);
		},
	});

	pi.registerCommand("roadraven-theme", {
		description: `Switch the pane theme: ${THEME_CHOICES.join(", ")}`,
		handler: async (args, ctx) => {
			const name = args.trim();
			if (!THEME_CHOICES.includes(name))
				return ctx.ui.notify(
					`Pick one of: ${THEME_CHOICES.join(", ")}`,
					"warning",
				);
			readTheme = createThemeReader(name);
			syncTheme();
		},
	});
}
