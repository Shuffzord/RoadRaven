/**
 * RoadRaven pane for Pi: phase 1 UI stub.
 *
 * Draws the Claude Code HUD's pane on the demo roadmap in fixtures/ (open the same file in the
 * RoadRaven app to compare), with made-up agents. Nothing is written to RoadRaven: Send, Run, Next
 * and "Show in app" act on local state and say what they would do.
 *
 *   pi -e plugins/pi-roadraven/src/index.ts [--rr-pane overlay|widget] [--rr-theme amber]
 *        [--rr-spinner raven] [--rr-still]
 *
 *   alt+r                    focus the pane (esc gives the keyboard back to the editor)
 *   /roadraven               show or hide the pane
 *   /roadraven-demo <state>  normal, connecting, offline, noFile, tooLarge, other, empty
 *   /roadraven-theme <name>  amber, dark, light, moss, paper, slate, contrast, high-contrast
 */
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { OverlayHandle, TUI } from "@earendil-works/pi-tui";
import { CHOICE, type Decision } from "@roadraven/hud-core/plan";
import { ravenWord } from "@roadraven/hud-core/spinner";
import {
	DEMO_STATES,
	type DemoState,
	demoData,
	loadPalette,
	THEME_NAMES,
} from "./demo";
import {
	isBusy,
	type PaneActions,
	type PaneData,
	RoadRavenPane,
	sections,
	statusText,
} from "./pane";

const KEY = "roadraven";
const SIDE_MIN_COLUMNS = 100;

const rows = (share: number) =>
	Math.max(8, Math.floor((process.stdout.rows || 40) * share));

export default function (pi: ExtensionAPI) {
	pi.registerFlag("rr-pane", {
		description:
			"RoadRaven pane container: overlay (right side) or widget (above the editor)",
		type: "string",
		default: "overlay",
	});
	pi.registerFlag("rr-theme", {
		description: `RoadRaven pane theme: ${THEME_NAMES.join(", ")}`,
		type: "string",
		default: "amber",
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

	let data: PaneData = demoData("normal");
	let palette = loadPalette(String(pi.getFlag("rr-theme")));
	let pane: RoadRavenPane | undefined;
	let handle: OverlayHandle | undefined;
	let closeOverlay: (() => void) | undefined;
	let isShown = false;
	const isWidget = () => pi.getFlag("rr-pane") === "widget";
	const still = () => pi.getFlag("rr-still") === true;

	const findTitle = (id: string) =>
		data.snap.nodes.find((n) => n.id === id)?.title ?? id;

	function refreshStatus(ctx: ExtensionContext) {
		ctx.ui.setStatus(KEY, data.error ? undefined : statusText(data));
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
			send: () => send(ctx),
			start: (id) => start(ctx, id),
			goTo: (id) =>
				ctx.ui.notify(
					`RoadRaven stub · would show "${findTitle(id)}" in the app`,
					"info",
				),
			retry: () => setDemo(ctx, "normal"),
			unfocus: () => unfocus(),
			changed: () => refreshStatus(ctx),
		};
	}

	// Stub of the HUD's Send: the decided items leave the UAT list as if written, and nothing is sent.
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

	function setDemo(ctx: ExtensionContext, state: DemoState) {
		const next = demoData(state);
		pane?.update((s) => Object.assign(s, next));
		if (!pane) data = next;
		refreshStatus(ctx);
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
		refreshStatus(ctx);
		show(ctx);
	});

	pi.on("session_shutdown", async () => {
		closeOverlay?.();
		closeOverlay = undefined;
		pane?.dispose();
		pane = undefined;
		handle = undefined;
	});

	pi.on("agent_start", async (_e, ctx) => spin(ctx, "requesting"));
	pi.on("turn_start", async (_e, ctx) => spin(ctx, "thinking"));
	pi.on("tool_execution_start", async (_e, ctx) => spin(ctx, "tool-use"));

	pi.registerShortcut("alt+r", {
		description: "Focus the RoadRaven pane",
		handler: (ctx) => focus(ctx),
	});

	pi.registerCommand("roadraven", {
		description: "Show or hide the RoadRaven pane",
		handler: async (_args, ctx) => (isShown ? hide(ctx) : show(ctx)),
	});

	pi.registerCommand("roadraven-demo", {
		description: `Switch the stub's data: ${DEMO_STATES.join(", ")}`,
		handler: async (args, ctx) => {
			const state = args.trim() as DemoState;
			if (!DEMO_STATES.includes(state))
				return ctx.ui.notify(
					`Pick one of: ${DEMO_STATES.join(", ")}`,
					"warning",
				);
			setDemo(ctx, state);
		},
	});

	pi.registerCommand("roadraven-theme", {
		description: `Switch the pane theme: ${THEME_NAMES.join(", ")}`,
		handler: async (args, ctx) => {
			const name = args.trim();
			if (!THEME_NAMES.includes(name))
				return ctx.ui.notify(
					`Pick one of: ${THEME_NAMES.join(", ")}`,
					"warning",
				);
			palette = loadPalette(name);
			pane?.update(() => {
				if (pane) pane.palette = palette;
			});
		},
	});
}
