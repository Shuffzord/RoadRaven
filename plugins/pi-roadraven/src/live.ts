// The pane's live mode: the roadmap open in RoadRaven, polled through the Event API client and
// written into the pane's data in place, as the Claude Code HUD's register.tsx does it — 4 s polls,
// 30 s once unreachable for a minute, "connecting" for the first 15 s, a redraw only when
// `filePath@revision` moves, UAT notes fetched apart (the trimmed tree has none), one auto-open,
// a toast per batch of newly ready UAT, and the nodes this session's RoadRaven calls set working.
// Nothing runs at import time: the host creates one in session_start and stops it at shutdown.
import { uatToast } from "@roadraven/hud-core/plan";
import {
	describeAction,
	flatten,
	isReadyUat,
	notesById,
	type RawNode,
	roadmapTitle,
	uatQueries,
	withNotes,
} from "@roadraven/hud-core/roadmap";
import type {
	HudConnKind,
	HudError,
	HudNode,
	HudUatNotes,
} from "@roadraven/hud-core/types";
import { connKindOf, type Roadmap, type RoadRavenClient } from "./client";
import { MAIN, type PaneData, statusText } from "./pane";

export const POLL_MS = 4000;
export const SLOW_POLL_MS = 30_000;
export const BACKOFF_AFTER_MS = 60_000;
export const STARTING_MS = 15_000;

const RR_TOOL = /^mcp__roadraven__/;
// Answers that don't change while the app comes up: shown as they are even in the grace period.
const STEADY: ReadonlySet<HudConnKind> = new Set(["noFile", "tooLarge"]);

// What the loop asks of the Pi host: the pane's data changed in place, a toast, the pane shown.
export type LiveHost = {
	apply(fn: (d: PaneData) => void): void;
	notify(text: string): void;
	open(): void;
};

export type LiveOptions = {
	client: RoadRavenClient;
	host: LiveHost;
	// Called before every refresh: the follow-app theme is re-checked as often as the roadmap.
	syncTheme?: () => void;
	now?: () => number;
};

export type Live = {
	// Starts polling; the promise settles when the first refresh has.
	start(): Promise<void>;
	refresh(): Promise<void>;
	// The pane's Retry: asks at once, and leaves the slow backoff.
	retry(): Promise<void>;
	toolStart(toolName: string, args: unknown): void;
	toolEnd(toolName: string): Promise<void>;
	// The agent's run ended: the main session has no current action any more.
	agentEnd(): void;
	// Stops the timer and closes the client; safe to call twice.
	stop(): Promise<void>;
};

// The pane's data before the app has answered.
export const liveData = (): PaneData => ({
	snap: { title: "", nodes: [] },
	who: {},
	owner: {},
	act: {},
	decided: {},
	noteText: "",
	itemText: {},
	backlogOpen: false,
	notesOpen: {},
	lastSent: null,
	sending: false,
	confirmId: "",
	starts: {},
	error: { kind: "connecting", detail: "" },
});

// Pi's status line: cleared while RoadRaven can't be used, as the HUD's status(undefined).
export const statusLine = (d: PaneData) =>
	d.error ? undefined : statusText(d);

const keep = <T>(all: Record<string, T>, isKept: (id: string) => boolean) =>
	Object.fromEntries(Object.entries(all).filter(([id]) => isKept(id)));

// The nodes a RoadRaven tool call sets in progress: updateNodeStatus, or each of updateNodes.
function claimedNodes(toolName: string, args: unknown): string[] {
	if (!RR_TOOL.test(toolName)) return [];
	const a = args as { updates?: unknown } | undefined;
	const items = (Array.isArray(a?.updates) ? a.updates : [a]) as {
		nodeId?: unknown;
		status?: unknown;
	}[];
	return items.flatMap((u) =>
		typeof u?.nodeId === "string" && u.status === "in-progress"
			? [u.nodeId]
			: [],
	);
}

// The snapshot drawn and what the user decided, after a new revision: owners of nodes gone or
// completed go, and so do marks on items that are no longer ready to test.
function applyNodes(d: PaneData, title: string, nodes: HudNode[]) {
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const ready = new Set(nodes.filter(isReadyUat).map((n) => n.id));
	d.snap = { title, nodes };
	d.owner = keep(d.owner, (id) => {
		const n = byId.get(id);
		return n !== undefined && n.status !== "completed";
	});
	d.decided = keep(d.decided, (id) => ready.has(id));
	d.itemText = keep(d.itemText, (id) => ready.has(id));
}

export function createLive(opts: LiveOptions): Live {
	const { client, host } = opts;
	const now = opts.now ?? Date.now;
	const startedAt = now();
	let timer: ReturnType<typeof setInterval> | undefined;
	let isStopped = false;
	let offlineSince = 0;
	let lastTry = 0;
	// `filePath@revision` of the snapshot drawn; "" after a failed read, so the next answer redraws.
	let seenKey = "";
	let uat: HudUatNotes = { sig: null, notes: {}, isFailing: false };
	let seenUat: string[] = [];
	let isOpened = false;
	// The error the pane shows, to redraw only when it changes; liveData starts at "connecting".
	let shown = JSON.stringify(liveData().error);
	let running: Promise<void> | null = null;
	let isAgain = false;

	async function findUat(nodes: HudNode[]) {
		const found: RawNode[] = [];
		for (const query of uatQueries(nodes)) {
			const r = await client.request<{ nodes?: { node: RawNode }[] }>(
				"findNodes",
				query,
			);
			found.push(...(r.nodes ?? []).map((f) => f.node));
		}
		return found;
	}

	// Once per revision; on a failure the last notes stay drawn and the next poll asks again.
	async function uatNotesFor(nodes: HudNode[], key: string) {
		if (uat.sig === key) return uat.notes;
		try {
			uat = {
				sig: key,
				notes: notesById(await findUat(nodes)),
				isFailing: false,
			};
		} catch {
			uat = { ...uat, isFailing: true };
		}
		return uat.notes;
	}

	// Only what is ready now stays seen: an item sent back for a fix toasts again on its re-test.
	function announceUat(nodes: HudNode[]) {
		const ready = nodes.filter(isReadyUat);
		const fresh = ready.filter((n) => !seenUat.includes(n.id));
		if (fresh.length > 0) host.notify(uatToast(fresh));
		seenUat = ready.map((n) => n.id);
	}

	async function applyRoadmap(r: Roadmap, key: string) {
		const lean = flatten(r.nodes);
		const nodes = withNotes(lean, await uatNotesFor(lean, key));
		if (isStopped) return;
		host.apply((d) => applyNodes(d, roadmapTitle(r.nodes, r.title), nodes));
		seenKey = key;
		announceUat(nodes);
	}

	function markOnline() {
		offlineSince = 0;
		showError(null);
		if (isOpened) return;
		isOpened = true;
		host.open();
	}

	function markOffline(err: unknown) {
		const state = client.state() ?? {
			kind: connKindOf(err),
			detail: (err as Error).message,
		};
		const isStarting = now() - startedAt < STARTING_MS;
		const error: HudError =
			isStarting && !STEADY.has(state.kind)
				? { ...state, kind: "connecting" }
				: state;
		offlineSince ||= now();
		seenKey = "";
		showError(error);
	}

	function showError(error: HudError | null) {
		const next = JSON.stringify(error);
		if (next === shown) return;
		shown = next;
		host.apply((d) => {
			d.error = error;
		});
	}

	async function refreshOnce() {
		opts.syncTheme?.();
		lastTry = now();
		try {
			const r = await client.readRoadmap();
			if (isStopped) return;
			const key = `${r.filePath}@${r.revision}`;
			if (key !== seenKey || uat.isFailing) await applyRoadmap(r, key);
			if (!isStopped) markOnline();
		} catch (err) {
			if (!isStopped) markOffline(err);
		}
	}

	// One refresh at a time, so a slow earlier read never overwrites a newer snapshot; asked while
	// one runs, it runs once more after it.
	function refresh(): Promise<void> {
		if (running) {
			isAgain = true;
			return running;
		}
		running = (async () => {
			do {
				isAgain = false;
				await refreshOnce();
			} while (isAgain && !isStopped);
		})().finally(() => {
			running = null;
		});
		return running;
	}

	// Unreachable for a minute: ask every 30 s instead of every 4 s.
	const isBackingOff = (t: number) =>
		offlineSince > 0 &&
		t - offlineSince > BACKOFF_AFTER_MS &&
		t - lastTry < SLOW_POLL_MS;

	return {
		start() {
			timer ??= setInterval(() => {
				if (!isBackingOff(now())) void refresh();
			}, POLL_MS);
			return refresh();
		},
		refresh,
		retry() {
			offlineSince = 0;
			return refresh();
		},
		toolStart(toolName, args) {
			const claimed = claimedNodes(toolName, args);
			host.apply((d) => {
				d.act[MAIN] = describeAction({
					tool: toolName,
					...(args as Record<string, unknown>),
				});
				for (const id of claimed) d.owner[id] = MAIN;
			});
		},
		async toolEnd(toolName) {
			if (RR_TOOL.test(toolName)) await refresh();
		},
		agentEnd() {
			host.apply((d) => {
				delete d.act[MAIN];
			});
		},
		async stop() {
			if (isStopped) return;
			isStopped = true;
			clearInterval(timer);
			timer = undefined;
			await client.close();
		},
	};
}
