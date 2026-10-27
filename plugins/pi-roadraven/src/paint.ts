// Truecolor ANSI for the HUD palette's hex colours, and the width maths for one pane line.
// Pi resets styling after every rendered line, so each line carries its own colours.
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { rgbOf } from "@roadraven/hud-core/theme";

const rgb = (hex: string) => {
	const [r = 0, g = 0, b = 0] = rgbOf(hex) ?? [];
	return `${r};${g};${b}`;
};

const BG_RESET = "\x1b[49m";
const bgOn = (hex: string) => `\x1b[48;2;${rgb(hex)}m`;

export const fg = (hex: string, s: string) =>
	`\x1b[38;2;${rgb(hex)}m${s}\x1b[39m`;
export const bg = (hex: string, s: string) => `${bgOn(hex)}${s}${BG_RESET}`;
export const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;

// A whole line on the panel colour: every inner background reset falls back to the panel, not the
// terminal's own background.
export const onPanel = (hex: string, s: string) =>
	bg(hex, s.replaceAll(BG_RESET, bgOn(hex)));

// The selected control on a panel line: `ink` on `fill`, then back to the panel colour.
export const lit = (fill: string, ink: string, panel: string, s: string) =>
	`${bgOn(fill)}${fg(ink, bold(s))}${bgOn(panel)}`;

export const pad = (s: string, width: number) =>
	s + " ".repeat(Math.max(0, width - visibleWidth(s)));

export const fitWidth = (s: string, width: number) =>
	pad(truncateToWidth(s, width, "…"), width);

// `left` cut to leave room for `right`, which sits flush with the right edge.
export function split(left: string, right: string, width: number) {
	const room = width - visibleWidth(right);
	if (room < 4) return fitWidth(left, width);
	return fitWidth(left, room) + right;
}
