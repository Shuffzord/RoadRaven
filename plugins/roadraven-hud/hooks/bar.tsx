// A node's progress bar: a surface module (Client) that eases the fill from the old done count to
// the new one on the surface's frame clock. The glyph maths and the easing are pure, in core/bar.
import type { ClientElements, ClientModule } from "claude-code";
import { barGlyphs, barLabel, EASE_MS, eased } from "./core/bar";

const TICK_MS = 50;

export const barKey = (nodeId: string) => `bar-${nodeId}`;

// `fill`, `rest` and `label` are colours: the done part, the rest of the bar, and the numbers.
export type BarProps = {
	done: number;
	total: number;
	still: boolean;
	fill: string;
	rest: string;
	label: string;
};

// The bar as drawn, by a surface module here or by the pane where a surface has no Client.
export function barLine(
	Text: ClientElements["Text"],
	p: BarProps,
	fraction: number,
) {
	const { filled, empty } = barGlyphs(fraction);
	return (
		<Text wrap="truncate-end">
			<Text color={p.fill}>{filled}</Text>
			<Text color={p.rest}>{empty}</Text>
			<Text color={p.label}> {barLabel(p.done, p.total)}</Text>
		</Text>
	);
}

// Easing from `from` to `to`, `t` ms in; `id` names the tween whose clock may move it.
type BarState = { from: number; to: number; t: number; id: number };
type Surface = Parameters<ClientModule<BarProps, BarState>>[1];

const shown = (s: BarState) => eased(s.from, s.to, s.t / EASE_MS);

// One clock per tween: it stops at the end, or once a newer tween has taken over.
function tween(surface: Surface, id: number) {
	const stop = surface.every(TICK_MS, () => {
		const s = surface.state;
		if (s?.id !== id || s.t >= EASE_MS) {
			stop();
			return;
		}
		surface.setState({ ...s, t: Math.min(EASE_MS, s.t + TICK_MS) });
	});
}

// A new count: the first one, or any under still mode, is drawn at once; else a tween from where
// the bar is now.
function retarget(surface: Surface, to: number, still: boolean): BarState {
	const s = surface.state;
	const isJump = s === undefined || still;
	const next = isJump
		? { from: to, to, t: EASE_MS, id: 0 }
		: { from: shown(s), to, t: 0, id: s.id + 1 };
	surface.setState(next);
	if (!isJump) tween(surface, next.id);
	return next;
}

const Bar: ClientModule<BarProps, BarState> = (props, surface) => {
	const to = props.done / props.total;
	const s = surface.state;
	const now = s && s.to === to ? s : retarget(surface, to, props.still);
	return barLine(surface.elements.Text, props, shown(now));
};
export default Bar;
