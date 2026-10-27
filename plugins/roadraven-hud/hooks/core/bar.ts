// GENERATED from packages/hud-core/src/bar.ts by scripts/sync-hud-core.ts — do not edit.
// A node's progress bar, the pure part: the glyphs for a fraction, the label, and the easing.
// Each surface draws and animates it its own way (the Claude Code mod in hooks/bar.tsx).

export const BAR_CELLS = 12;
export const EASE_MS = 400;
const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];

// Ease-out cubic from `from` to `to` at `t` (0 to 1, clamped): exact at both ends.
export function eased(from: number, to: number, t: number) {
	if (t <= 0) return from;
	if (t >= 1) return to;
	return from + (to - from) * (1 - (1 - t) ** 3);
}

// The bar's cells for a fraction, to the nearest eighth of a cell.
export function barGlyphs(fraction: number, cells = BAR_CELLS) {
	const eighths = Math.round(Math.min(1, Math.max(0, fraction)) * cells * 8);
	const full = Math.floor(eighths / 8);
	const part = EIGHTHS[eighths % 8] ?? "";
	return {
		filled: "█".repeat(full) + part,
		empty: "░".repeat(cells - full - (part ? 1 : 0)),
	};
}

export const barLabel = (done: number, total: number) =>
	`${String(Math.round((done / total) * 100)).padStart(3)}%  ${done}/${total}`;

// `███████▋░░░░  64%  7/11`: the bar at `fraction` (eased), the numbers at the count itself.
export const progressText = (fraction: number, done: number, total: number) => {
	const { filled, empty } = barGlyphs(fraction);
	return `${filled}${empty} ${barLabel(done, total)}`;
};
