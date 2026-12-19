/**
 * Draws the tree the mod returned as HTML in a terminal's look: one cell is
 * 1ch wide and one row tall. This is a rendering of the mod's own drawing,
 * not a capture of Claude Code; the terminal's own paint (button frames,
 * default ink) is imitated from a real capture (screenshots/hud-uat.png).
 */
import { DUMP_MARKER } from "./dumpTest";

/** One element of a drawn tree, as `ui.drawn()` returns it. */
export interface PaneElement {
	type: string;
	props?: Record<string, unknown>;
	children?: (PaneElement | string)[];
}

export interface PaneDump {
	pane: PaneElement;
	/** Each Client's own drawing, by its key. */
	clients: Record<string, PaneElement>;
}

/** Terminal ink for what the mod leaves to the surface. */
export const TERMINAL = {
	bg: "#0e0c0a",
	fg: "#d9d4ca",
	dim: "#8a847a",
	primaryButton: "#b1b9f9",
	row: 20,
} as const;

/** The drawn trees out of `claude plugin test`'s failure message; throws when they are missing. */
export function parsePaneDump(output: string): PaneDump {
	const line = output
		.split("\n")
		.find((l) => l.trimStart().startsWith('Received: "{'));
	if (!line || !output.includes(DUMP_MARKER)) {
		throw new Error(
			`No pane dump in the test output:\n${output.slice(0, 2000)}`,
		);
	}
	const quoted = line
		.slice(line.indexOf("Received: ") + "Received: ".length)
		.trim();
	return JSON.parse(JSON.parse(quoted)) as PaneDump;
}

const escapeHtml = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const num = (value: unknown) => (typeof value === "number" ? value : 0);

/** Ink box props as CSS: cells are ch, rows are TERMINAL.row px. */
function boxStyle(p: Record<string, unknown>): string {
	const row = TERMINAL.row;
	const css = [
		"display:flex",
		`flex-direction:${p.flexDirection === "column" ? "column" : "row"}`,
		`margin:${num(p.marginTop) * row}px ${num(p.marginRight)}ch 0 ${num(p.marginLeft)}ch`,
		`padding:0 ${num(p.paddingX)}ch`,
		"min-width:0",
	];
	if (p.flexGrow) css.push(`flex-grow:${p.flexGrow}`);
	if (typeof p.justifyContent === "string")
		css.push(`justify-content:${p.justifyContent}`);
	if (typeof p.backgroundColor === "string")
		css.push(`background:${p.backgroundColor}`);
	return css.join(";");
}

/**
 * A bordered box takes a whole cell on each side; its line runs through the
 * middle of that cell, as box-drawing characters do.
 */
function borderStyle(p: Record<string, unknown>): string {
	if (!p.borderStyle) return "";
	const color =
		typeof p.borderColor === "string" ? p.borderColor : TERMINAL.dim;
	const half = TERMINAL.row / 2;
	return [
		`border:1px solid ${color}`,
		`border-radius:${p.borderStyle === "round" ? 6 : 0}px`,
		`margin-block:${half}px`,
		"margin-inline:0.5ch",
		`padding-block:${half - 1}px`,
		"padding-inline:calc(0.5ch - 1px)",
	].join(";");
}

function textStyle(p: Record<string, unknown>): string {
	const css: string[] = [];
	if (typeof p.color === "string") css.push(`color:${p.color}`);
	if (typeof p.backgroundColor === "string")
		css.push(`background:${p.backgroundColor}`);
	if (p.bold) css.push("font-weight:700");
	if (p.dimColor) css.push("opacity:0.6");
	return css.join(";");
}

type Draw = (
	el: PaneElement,
	clients: PaneDump["clients"],
	block: boolean,
) => string;

const kids = (el: PaneElement, clients: PaneDump["clients"], block: boolean) =>
	(el.children ?? [])
		.map((c) =>
			typeof c === "string" ? escapeHtml(c) : drawElement(c, clients, block),
		)
		.join("");

const drawBox: Draw = (el, clients) => {
	const p = el.props ?? {};
	const style = [boxStyle(p), borderStyle(p)].filter(Boolean).join(";");
	return `<div style="${style}">${kids(el, clients, true)}</div>`;
};

const drawText: Draw = (el, clients, block) => {
	const p = el.props ?? {};
	const inner = kids(el, clients, false);
	if (!block) return `<span style="${textStyle(p)}">${inner}</span>`;
	const cut =
		p.wrap === "truncate-end"
			? "overflow:hidden;text-overflow:ellipsis;min-width:0;"
			: "";
	return `<div class="t" style="${cut}${textStyle(p)}">${inner}</div>`;
};

/** A plain Button draws its children (or its label); others are the terminal's [ label ]. */
const drawButton: Draw = (el, clients) => {
	const p = el.props ?? {};
	if (p.plain) {
		const inner = el.children?.length
			? kids(el, clients, false)
			: escapeHtml(String(p.label ?? ""));
		return `<div class="t">${inner}</div>`;
	}
	const color = p.variant === "primary" ? TERMINAL.primaryButton : TERMINAL.fg;
	return `<div class="t" style="color:${color};font-weight:700">[ ${escapeHtml(String(p.label ?? ""))} ]</div>`;
};

const drawInput: Draw = (el) =>
	`<div class="t" style="color:${TERMINAL.dim}">${escapeHtml(String(el.props?.placeholder ?? ""))}</div>`;

const drawClient: Draw = (el, clients) => {
	const drawn = clients[String(el.props?.key ?? "")];
	return drawn ? drawElement(drawn, clients, true) : "";
};

const DRAW: Record<string, Draw> = {
	Box: drawBox,
	Text: drawText,
	Button: drawButton,
	Input: drawInput,
	Client: drawClient,
};

/** One element as HTML; an element type the terminal table lacks draws nothing. */
export function drawElement(
	el: PaneElement,
	clients: PaneDump["clients"],
	block = true,
): string {
	const draw = DRAW[el.type];
	return draw ? draw(el, clients, block) : "";
}

/** One line of the chat beside the pane: a role glyph and its text. */
export interface ChatLine {
	glyph: string;
	text: string;
	color?: string;
}

const chatHtml = (lines: readonly ChatLine[]) =>
	lines
		.map(
			(l) =>
				`<div class="t" style="color:${l.color ?? TERMINAL.fg}">${escapeHtml(l.glyph)} ${escapeHtml(l.text)}</div>`,
		)
		.join("");

/** The whole terminal: a chat column, then the pane at its own width. */
export function terminalPage(
	dump: PaneDump,
	chat: readonly ChatLine[],
	paneColumns: number,
): string {
	const row = TERMINAL.row;
	return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:${TERMINAL.bg};color:${TERMINAL.fg};font:14px/${row}px "Cascadia Mono",Consolas,"DejaVu Sans Mono",monospace}
.term{display:flex;gap:2ch;padding:${row}px 2ch;align-items:flex-start}
.chat{flex:1;min-width:0;display:flex;flex-direction:column}
.pane{width:${paneColumns + 4}ch;flex:none}
.t{white-space:pre;min-height:${row}px}
</style></head><body><div class="term"><div class="chat">${chatHtml(chat)}</div><div class="pane">${drawElement(dump.pane, dump.clients)}</div></div></body></html>`;
}
