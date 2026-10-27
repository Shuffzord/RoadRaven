// The HUD's buttons as pane controls: each is drawn inside zero-width markers, and once a frame
// is laid out the markers are lifted out to find where each control landed (row and columns) and
// to draw the selected one highlighted.
import { visibleWidth } from "@earendil-works/pi-tui";
import { CHOICE } from "@roadraven/hud-core/plan";

export type ControlId =
	| "pass"
	| "fail"
	| "note"
	| "more"
	| "open"
	| "send"
	| "toggle"
	| "run"
	| "next"
	| "start"
	| "cancel"
	| "retry";

// The text a control is drawn with, where it is fixed.
export const LABEL = {
	pass: `[${CHOICE.pass.label}]`,
	fail: `[${CHOICE.fail.label}]`,
	open: "↗",
	more: "more",
	less: "less",
	show: "[show]",
	hide: "[hide]",
	run: "[ Run ]",
	next: "[ Next ]",
	start: "[ Start agent ]",
	cancel: "[ Cancel ]",
	retry: "[ Retry ]",
} as const;

// What ⏎ on the control does, as the footer names it.
export const ACTION: Record<ControlId, string> = {
	pass: "pass",
	fail: "fail",
	note: "note",
	more: "notes",
	open: "show in app",
	send: "send",
	toggle: "show/hide",
	run: "run",
	next: "next",
	start: "start agent",
	cancel: "cancel",
	retry: "retry",
};

// Letter shortcuts: the control each one activates on the selected target, if that target has it.
export const SHORTCUT: Record<string, ControlId> = {
	p: "pass",
	f: "fail",
	e: "note",
	m: "more",
	g: "open",
	r: "run",
	n: "next",
};

const CLOSE = "\x1b_rr\x07";
// biome-ignore lint/suspicious/noControlCharactersInRegex: the markers are escape sequences
const SPAN = /\x1b_rr:(\d+):(\w+)\x07([\s\S]*?)\x1b_rr\x07/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: a marker whose close was cut off
const STRAY = /\x1b_rr[^\x07]*\x07/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: colour codes inside a control
const SGR = /\x1b\[[0-9;]*m/g;

// `text` as control `id` of target number `target`; terminals never see the markers.
export const control = (target: number, id: ControlId, text: string) =>
	`\x1b_rr:${target}:${id}\x07${text}${CLOSE}`;

// Where a control landed: row `y`, columns `x0` up to (not including) `x1`.
export type Hit = {
	y: number;
	x0: number;
	x1: number;
	target: number;
	id: ControlId;
};

type Selected = { target: number; id: ControlId } | undefined;

function liftRow(
	row: string,
	y: number,
	sel: Selected,
	lit: (plain: string) => string,
	hits: Hit[],
) {
	let out = "";
	let last = 0;
	for (const m of row.matchAll(SPAN)) {
		out += row.slice(last, m.index);
		const target = Number(m[1]);
		const id = m[2] as ControlId;
		const text = m[3] ?? "";
		const isOn = sel?.target === target && sel.id === id;
		const x0 = visibleWidth(out);
		out += isOn ? lit(text.replace(SGR, "")) : text;
		hits.push({ y, x0, x1: visibleWidth(out), target, id });
		last = m.index + m[0].length;
	}
	return (out + row.slice(last)).replace(STRAY, "");
}

// The rows without markers, the selected control drawn by `lit`, and every control's position.
export function lift(
	rows: string[],
	sel: Selected,
	lit: (s: string) => string,
) {
	const hits: Hit[] = [];
	const out = rows.map((row, y) => liftRow(row, y, sel, lit, hits));
	return { rows: out, hits };
}
