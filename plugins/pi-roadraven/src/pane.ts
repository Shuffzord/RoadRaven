// The RoadRaven pane as a pi-tui component: the Claude Code HUD's layout (draw.tsx, register.tsx's
// drawing) drawn as terminal lines, with a keyboard cursor standing in for the HUD's buttons.
import {
	type Component,
	type KeyId,
	matchesKey,
	type TUI,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { barGlyphs, barLabel } from "@roadraven/hud-core/bar";
import {
	frameAt,
	MARK_MODE,
	MARK_TICK_MS,
	STILL_FRAME,
} from "@roadraven/hud-core/mark";
import { CHOICE, type Decision } from "@roadraven/hud-core/plan";
import {
	CONN,
	isFixingUat,
	isReadyUat,
	isUat,
	kTokens,
	lastFailure,
	shortModel,
	since,
	workCounts,
} from "@roadraven/hud-core/roadmap";
import type {
	HudAgent,
	HudError,
	HudNode,
	HudPalette,
	HudPaneData,
	HudSent,
} from "@roadraven/hud-core/types";
import { bg, bold, fg, fitWidth, onPanel, split } from "./paint";

const BACKLOG_MAX = 12;
const NOTES_LONG = 80;
// Below this many body columns the header drops the raven mark, as the HUD does.
export const MARK_MIN_COLUMNS = 48;

export type PaneData = HudPaneData & { error: HudError | null };

// What the pane asks of its host: text entry, writes and focus live outside the component.
export type PaneActions = {
	editItemNote(id: string, d: Decision): void;
	editNote(): void;
	send(): void;
	start(id: string): void;
	goTo(id: string): void;
	retry(): void;
	unfocus(): void;
	changed(): void;
};

type Target =
	| { kind: "active" | "uat" | "row"; id: string }
	| { kind: "send" | "backlog" | "retry" };

const sameTarget = (a: Target | undefined, b: Target | undefined) =>
	a?.kind === b?.kind &&
	(a && "id" in a ? a.id : "") === (b && "id" in b ? b.id : "");

// One rendered body line and the target it belongs to, if any.
type Line = { text: string; target?: number };

export const hasMoreNotes = (notes: string) =>
	notes.includes("\n") || notes.length > NOTES_LONG;

const sentTime = (at: number) => new Date(at).toTimeString().slice(0, 5);

export const isBusy = (d: PaneData, id: string) => {
	const ownerId = d.owner[id];
	return (
		d.starts[id] === true ||
		(ownerId !== undefined && d.who[ownerId]?.isDone !== true)
	);
};

// The pane's sections, as the HUD's drawPane splits the snapshot.
export function sections(d: PaneData) {
	const nodes = d.snap.nodes;
	const { active, working, awaiting } = workCounts(nodes);
	const uat = nodes.filter(isReadyUat);
	const linked = new Set(Object.values(d.owner));
	return {
		active,
		working,
		awaiting,
		uat,
		fixing: nodes.filter(isFixingUat),
		waiting: nodes.filter((n) => isUat(n) && n.status === "not-started").length,
		backlog: nodes.filter((n) => n.status === "not-started" && !isUat(n)),
		loose: Object.values(d.who).filter((a) => !a.isDone && !linked.has(a.id)),
	};
}

export const statusText = (d: PaneData) => {
	const s = sections(d);
	return `RR ${s.working} active · ${s.awaiting} awaiting · ${s.uat.length} UAT`;
};

export class RoadRavenPane implements Component {
	data: PaneData;
	palette: HudPalette;
	isFocused = false;
	private cursor = 0;
	private scroll = 0;
	private targets: Target[] = [];
	private clock: ReturnType<typeof setInterval> | undefined;
	private t = 0;

	constructor(
		private tui: TUI,
		data: PaneData,
		palette: HudPalette,
		private actions: PaneActions,
		private opts: { still: boolean; maxRows: () => number },
	) {
		this.data = data;
		this.palette = palette;
		this.startClock();
	}

	// The raven animates and the elapsed times tick; a still pane only redraws for the times.
	private startClock() {
		const every = this.opts.still ? 1000 : MARK_TICK_MS;
		this.clock = setInterval(() => {
			this.t += every;
			this.tui.requestRender();
		}, every);
	}

	dispose() {
		if (this.clock) clearInterval(this.clock);
		this.clock = undefined;
	}

	// pi-tui's Component interface: the TUI calls it, nothing here does.
	// fallow-ignore-next-line unused-class-member
	invalidate() {
		// Nothing cached: every render draws from the current data.
	}

	setFocused(isFocused: boolean) {
		this.isFocused = isFocused;
		this.tui.requestRender();
	}

	update(fn: (d: PaneData) => void) {
		fn(this.data);
		this.tui.requestRender();
		this.actions.changed();
	}

	// --- drawing ---------------------------------------------------------------------------------

	render(width: number): string[] {
		const P = this.palette;
		const err = this.data.error;
		const border = err ? P[CONN[err.kind].ink] : P.border;
		const inner = Math.max(10, width - 4);
		this.targets = [];
		const head = err ? [] : this.header(inner);
		const body = err ? this.errorBody(inner) : this.body(inner);
		this.cursor = Math.min(this.cursor, Math.max(0, this.targets.length - 1));
		const foot = this.footer(inner);
		const room = Math.max(
			3,
			this.opts.maxRows() - head.length - foot.length - 2,
		);
		const shown = this.window(body, room);
		const row = (s: string) =>
			fg(border, "│") +
			onPanel(P.bg, ` ${fitWidth(s, inner)} `) +
			fg(border, "│");
		return [
			fg(border, `╭${"─".repeat(inner + 2)}╮`),
			...[...head, ...shown, ...foot].map(row),
			fg(border, `╰${"─".repeat(inner + 2)}╯`),
		];
	}

	// Body lines scrolled so the selected target's first line stays in view.
	private window(lines: Line[], room: number): string[] {
		const at = lines.findIndex((l) => l.target === this.cursor);
		if (at >= 0 && this.isFocused) {
			if (at < this.scroll) this.scroll = at;
			if (at >= this.scroll + room) this.scroll = at - room + 1;
		}
		this.scroll = Math.max(0, Math.min(this.scroll, lines.length - room));
		const out = lines.slice(this.scroll, this.scroll + room);
		const P = this.palette;
		return out.map((l) => {
			const isOn = this.isFocused && l.target === this.cursor;
			return `${isOn ? fg(P.accent, "▸") : " "}${l.text}`;
		});
	}

	private header(w: number): string[] {
		const P = this.palette;
		const s = sections(this.data);
		const counts = `${s.working} active · ${s.awaiting} awaiting UAT · ${s.uat.length} UAT · ${s.backlog.length} backlog`;
		const countLine = fg(P.tertiary, `${counts} · ${P.name}`);
		const title = (brand: string) =>
			bold(fg(P.accent, brand)) + fg(P.primary, ` ${this.data.snap.title}`);
		if (w < MARK_MIN_COLUMNS)
			return [split(title("◆ RoadRaven"), "", w), countLine];
		const busy = Object.values(this.data.who).some((a) => !a.isDone);
		const frame = this.opts.still
			? STILL_FRAME
			: frameAt(this.t, busy ? MARK_MODE.BUSY : MARK_MODE.IDLE);
		const mark = frame.map((runs) =>
			runs
				.map((r) => fg(r.ink === "hi" ? P.primary : P.accent, r.text))
				.join(""),
		);
		return [
			`${mark[0]}  ${title("RoadRaven")}`,
			`${mark[1]}  ${countLine}`,
			mark[2] ?? "",
		];
	}

	private target(t: Target): number {
		const i = this.targets.findIndex((x) => sameTarget(x, t));
		if (i >= 0) return i;
		this.targets.push(t);
		return this.targets.length - 1;
	}

	private pill(label: string, count: number, extra = ""): string {
		const P = this.palette;
		const chip = bg(P.accent, bold(fg(P.onAccent, ` ${label} `)));
		return `${chip}${fg(P.tertiary, ` ${count} `)}${extra}`;
	}

	private quiet(text: string) {
		return fg(this.palette.tertiary, ` ${text}`);
	}

	private body(w: number): Line[] {
		const s = sections(this.data);
		return [
			...this.activeLines(w, s.active, s.loose),
			...this.uatLines(w, s.uat, s.fixing, s.waiting),
			...this.backlogLines(w, s.backlog),
		];
	}

	private activeLines(w: number, active: HudNode[], loose: HudAgent[]): Line[] {
		const out: Line[] = [
			{ text: "" },
			{ text: this.pill("ACTIVE WORK", active.length) },
		];
		if (active.length === 0)
			out.push({ text: this.quiet("nothing in progress") });
		for (const n of active) out.push(...this.activeNode(w, n));
		if (loose.length > 0) {
			out.push(
				{ text: "" },
				{ text: this.pill("AGENTS WITHOUT A NODE", loose.length) },
			);
			for (const a of loose)
				out.push(...this.agentLines(a).map((text) => ({ text })));
		}
		return out;
	}

	private activeNode(w: number, n: HudNode): Line[] {
		const P = this.palette;
		const d = this.data;
		const target = this.target({ kind: "active", id: n.id });
		const ownerId = d.owner[n.id];
		const a = ownerId ? d.who[ownerId] : undefined;
		const head = split(
			` ${fg(P.inProgress, "●")} ${fg(P.primary, n.title)}`,
			fg(P.tertiary, " ↗"),
			w - 1,
		);
		const lines = [head, ...this.progress(n)];
		lines.push(...(a ? this.agentLines(a) : [this.unowned(n, ownerId)]));
		return lines.map((text) => ({ text, target }));
	}

	private progress(n: HudNode): string[] {
		if (!n.total) return [];
		const P = this.palette;
		const done = n.done ?? 0;
		const { filled, empty } = barGlyphs(done / n.total);
		return [
			`    ${fg(P.completed, filled)}${fg(P.notStarted, empty)}${fg(P.tertiary, ` ${barLabel(done, n.total)}`)}`,
		];
	}

	private agentLines(a: HudAgent): string[] {
		const P = this.palette;
		const meta = `${shortModel(a.model)} · ${a.effort} · ${since(a.startedAt)}${a.tokens ? ` · ${kTokens(a.tokens)} tok` : ""}`;
		const head = `${fg(P.secondary, `    ${a.label}`)}${fg(P.tertiary, ` ${meta}`)}${a.isDone ? fg(P.completed, " ✓ done") : ""}`;
		const doing = this.data.act[a.id];
		return a.isDone || !doing
			? [head]
			: [head, fg(P.tertiary, `    ↳ ${doing}`)];
	}

	private unowned(n: HudNode, ownerId: string | undefined): string {
		const P = this.palette;
		if (n.awaitingUat)
			return fg(P.accent, `    ◆ awaiting UAT · ${n.awaitingUat} check(s)`);
		return fg(
			P.tertiary,
			`    ${ownerId === "main" ? "main session" : "no agent"}`,
		);
	}

	private uatLines(
		w: number,
		uat: HudNode[],
		fixing: HudNode[],
		waiting: number,
	): Line[] {
		const out: Line[] = [{ text: "" }, { text: this.pill("UAT", uat.length) }];
		if (uat.length === 0)
			out.push({ text: this.quiet("nothing waiting for acceptance") });
		for (const n of uat) out.push(...this.uatItem(w, n));
		for (const n of fixing)
			out.push(...this.fixingLines(n).map((text) => ({ text })));
		if (waiting > 0) out.push({ text: this.quiet(`${waiting} not ready yet`) });
		if (uat.length > 0) out.push(...this.sendLines(uat));
		const sent = this.sentLine(this.data.lastSent);
		if (sent) out.push({ text: sent });
		return out;
	}

	private uatItem(w: number, n: HudNode): Line[] {
		const P = this.palette;
		const choice = this.data.decided[n.id];
		const target = this.target({ kind: "uat", id: n.id });
		const [mark, ink] =
			choice === "pass"
				? ["  ✓ ", P.completed]
				: choice === "fail"
					? ["  ✗ ", P.blocked]
					: ["  ◆ ", P.accent];
		const lines = [
			split(
				fg(ink, mark) + fg(P.primary, n.title),
				fg(P.tertiary, " ↗"),
				w - 1,
			),
		];
		if (n.notes) lines.push(...this.uatNotes(w, n, n.notes));
		lines.push(
			`    ${this.choice("pass", choice === "pass")} ${this.choice("fail", choice === "fail")}`,
		);
		if (choice)
			lines.push(this.itemNote(choice, this.data.itemText[n.id] ?? ""));
		return lines.map((text) => ({ text, target }));
	}

	private uatNotes(w: number, n: HudNode, notes: string): string[] {
		const P = this.palette;
		const more = hasMoreNotes(notes);
		if (this.data.notesOpen[n.id])
			return [
				...wrapTextWithAnsi(fg(P.tertiary, notes), w - 6).map(
					(l) => `    ${l}`,
				),
				fg(P.secondary, "    less"),
			];
		const first = fg(P.tertiary, notes.split("\n")[0] ?? "");
		return [split(`    ${first}`, more ? fg(P.secondary, " more") : "", w - 1)];
	}

	private choice(d: Decision, isOn: boolean): string {
		const P = this.palette;
		const ink = P[CHOICE[d].ink];
		const label = CHOICE[d].label;
		if (!isOn) return fg(ink, `[${label}]`);
		return bg(ink, bold(fg(P.bg, ` ${label} `)));
	}

	private itemNote(d: Decision, text: string): string {
		const P = this.palette;
		if (!text) return fg(P.tertiary, `    e · ${CHOICE[d].placeholder}`);
		return `${fg(P.tertiary, `    ${text}`)}${fg(P.completed, " ✓ saved")}`;
	}

	private fixingLines(n: HudNode): string[] {
		const P = this.palette;
		const head = `${fg(P.blocked, "  ✗ ")}${fg(P.primary, n.title)}${fg(P.blocked, " · failed, waiting for a fix")}`;
		const f = lastFailure(n.notes);
		return f
			? [head, fg(P.blocked, `  ✗ failed (${f.date}): ${f.reason}`)]
			: [head];
	}

	private sendLines(uat: HudNode[]): Line[] {
		const P = this.palette;
		const d = this.data;
		const target = this.target({ kind: "send" });
		const marked = uat.filter((n) => d.decided[n.id]).length;
		const note = d.noteText
			? `${fg(P.tertiary, d.noteText)}${fg(P.completed, " ✓ saved")}`
			: fg(P.tertiary, "Note for the orchestrator (optional)");
		const label = d.sending
			? "Sending…"
			: `Send ${marked} decision(s) to orchestrator`;
		return [
			{ text: "" },
			{ text: note, target },
			{ text: bold(fg(P.accent, `[ ${label} ]`)), target },
		];
	}

	private sentLine(last: HudSent | null): string | undefined {
		if (!last) return undefined;
		const then = last.isAwake
			? "the orchestrator is on it"
			: "it will be read at your next prompt";
		return fg(
			this.palette.completed,
			` ✓ Sent ${last.count} decision(s) at ${sentTime(last.at)} — ${then}`,
		);
	}

	private backlogLines(w: number, backlog: HudNode[]): Line[] {
		const P = this.palette;
		const isOpen = this.data.backlogOpen;
		const target = this.target({ kind: "backlog" });
		const out: Line[] = [
			{ text: "" },
			{
				text: this.pill(
					"BACKLOG",
					backlog.length,
					fg(P.secondary, isOpen ? "[hide]" : "[show]"),
				),
				target,
			},
		];
		if (!isOpen) return out;
		for (const n of backlog.slice(0, BACKLOG_MAX))
			out.push(...this.backlogEntry(w, n));
		const hidden = backlog.length - BACKLOG_MAX;
		if (hidden > 0) out.push({ text: this.quiet(`+${hidden} more`) });
		return out;
	}

	private backlogEntry(w: number, n: HudNode): Line[] {
		const P = this.palette;
		const d = this.data;
		const target = this.target({ kind: "row", id: n.id });
		if (d.confirmId === n.id && !isBusy(d, n.id)) {
			const notes = n.notes?.split("\n")[0];
			return [
				`  ${fg(P.accent, "Start an agent on ")}${fg(P.primary, n.title)}`,
				...(notes ? [fg(P.tertiary, `  ${notes}`)] : []),
				`  ${bold(fg(P.accent, "[ Start agent ]"))}  ${fg(P.secondary, "[ Cancel ]")}`,
			].map((text) => ({ text, target }));
		}
		const indent = "  ".repeat(Math.min(n.depth, 4));
		const next = n.priority === "next" ? bold(fg(P.accent, " ↑ next")) : "";
		const run = isBusy(d, n.id)
			? fg(P.inProgress, " running ")
			: fg(P.secondary, "[ Run ]");
		const left = `${fg(P.notStarted, `${indent}○ `)}${fg(P.primary, n.title)}${next}`;
		return [
			{
				text: split(left, ` ${run} ${fg(P.secondary, "[ Next ]")}`, w - 1),
				target,
			},
		];
	}

	private errorBody(w: number): Line[] {
		const P = this.palette;
		const err = this.data.error;
		if (!err) return [];
		const c = CONN[err.kind];
		const target = this.target({ kind: "retry" });
		const lines: Line[] = [
			...wrapTextWithAnsi(fg(P[c.ink], `RoadRaven · ${c.text}`), w - 12).map(
				(text, i) => ({
					text:
						i === 0 ? split(text, fg(P.secondary, " [ Retry ]"), w - 1) : text,
					target,
				}),
			),
		];
		if (err.kind === "other") lines.push({ text: fg(P.tertiary, err.detail) });
		return lines;
	}

	private footer(w: number): string[] {
		const P = this.palette;
		if (!this.isFocused)
			return [fg(P.tertiary, fitWidth("alt+r focus · /roadraven hide", w))];
		return [fg(P.tertiary, fitWidth(this.hint(), w))];
	}

	private hint(): string {
		const t = this.targets[this.cursor];
		const move = "↑↓ move · esc back";
		switch (t?.kind) {
			case "uat":
				return `p pass · f fail · e note · m notes · g app · ${move}`;
			case "send":
				return `⏎ send · e note · ${move}`;
			case "backlog":
				return `⏎ show/hide · ${move}`;
			case "row":
				return this.data.confirmId === t.id
					? "⏎ start agent · esc cancel"
					: `r run · n next · g app · ${move}`;
			case "active":
				return `g show in app · ${move}`;
			case "retry":
				return `⏎ retry · ${move}`;
			default:
				return move;
		}
	}

	// --- keys ------------------------------------------------------------------------------------

	// Keys that act wherever the cursor is: the key, its letter alias, and what it does.
	private readonly navKeys: [
		KeyId,
		string | undefined,
		(t: Target | undefined) => void,
	][] = [
		["up", "k", () => this.move(-1)],
		["down", "j", () => this.move(1)],
		["escape", undefined, (t) => this.escape(t)],
		["enter", undefined, (t) => this.enter(t)],
	];

	// Keys that act on the selected target, by its kind (`id` is "" for a target without one).
	private readonly targetKeys: Partial<
		Record<Target["kind"], (id: string, key: string) => void>
	> = {
		uat: (id, key) => this.uatKey(id, key),
		row: (id, key) => this.rowKey(id, key),
		send: (_, key) => {
			if (key === "e") this.actions.editNote();
		},
		active: (id, key) => {
			if (key === "g") this.actions.goTo(id);
		},
	};

	handleInput(data: string) {
		const t = this.targets[this.cursor];
		const nav = this.navKeys.find(
			([key, alias]) => matchesKey(data, key) || data === alias,
		);
		if (nav) return nav[2](t);
		if (t) this.targetKeys[t.kind]?.("id" in t ? t.id : "", data);
	}

	private move(by: number) {
		const n = this.targets.length;
		if (n === 0) return;
		this.cursor = (this.cursor + by + n) % n;
		this.tui.requestRender();
	}

	private escape(t: Target | undefined) {
		if (t?.kind === "row" && this.data.confirmId === t.id)
			return this.update((d) => {
				d.confirmId = "";
			});
		this.actions.unfocus();
	}

	private enter(t: Target | undefined) {
		switch (t?.kind) {
			case "send":
				return this.actions.send();
			case "backlog":
				return this.update((d) => {
					d.backlogOpen = !d.backlogOpen;
				});
			case "row":
				if (this.data.confirmId === t.id) return this.actions.start(t.id);
				return this.update((d) => {
					d.confirmId = t.id;
				});
			case "retry":
				return this.actions.retry();
			case "active":
				return this.actions.goTo(t.id);
		}
	}

	private uatKey(id: string, key: string) {
		const toggle = (d: Decision) =>
			this.update((s) => {
				if (s.decided[id] === d) delete s.decided[id];
				else s.decided[id] = d;
			});
		if (key === "p") return toggle("pass");
		if (key === "f") return toggle("fail");
		if (key === "m")
			return this.update((s) => {
				if (s.notesOpen[id]) delete s.notesOpen[id];
				else s.notesOpen[id] = true;
			});
		const choice = this.data.decided[id];
		if (key === "e" && choice) return this.actions.editItemNote(id, choice);
		if (key === "g") return this.actions.goTo(id);
	}

	private rowKey(id: string, key: string) {
		if (key === "r")
			return this.update((d) => {
				d.confirmId = id;
			});
		if (key === "n")
			return this.update((d) => {
				d.snap.nodes = d.snap.nodes.map((n) =>
					n.id === id
						? { ...n, priority: n.priority === "next" ? undefined : "next" }
						: n,
				);
			});
		if (key === "g") return this.actions.goTo(id);
	}
}
