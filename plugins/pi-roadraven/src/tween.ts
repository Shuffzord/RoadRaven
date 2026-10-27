// Progress bars ease from the fraction they showed to a new one, as the HUD's bar.tsx does, on the
// pane's clock instead of a surface frame clock.
import { EASE_MS, eased } from "@roadraven/hud-core/bar";

type Tween = { from: number; to: number; at: number };

const shown = (s: Tween, t: number) =>
	eased(s.from, s.to, (t - s.at) / EASE_MS);

export class BarTweens {
	private bars = new Map<string, Tween>();

	// The fraction to draw for node `id` heading to `to` at clock time `t`. A first sighting, or
	// any change under `still`, is drawn at once.
	at(id: string, to: number, t: number, still: boolean): number {
		const s = this.bars.get(id);
		if (s && s.to === to) return shown(s, t);
		const from = s && !still ? shown(s, t) : to;
		this.bars.set(id, { from, to, at: t });
		return from;
	}
}
