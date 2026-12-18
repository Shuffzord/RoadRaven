import type { LogoFxVariant } from "../lib/logoFx/constants";
import type { DemoFold, DemoLine, DemoShot, DemoStep } from "./script";

export interface DemoRun {
	/** Stops before the next step; steps already applied stay. */
	stop(): void;
	/** True when the script reached its end, false when it was stopped. */
	finished: Promise<boolean>;
}

interface DemoPlayerDeps {
	apply(call: NonNullable<DemoStep["call"]>): Promise<unknown>;
	onSay(line: DemoLine): void;
	onFx(variant: LogoFxVariant): void;
	onShot(shot: DemoShot): void;
	onFold(fold: DemoFold): void;
	/** Script time per real time: 1 plays as written, 0.5 at half speed, 0 pauses. */
	rate(): number;
}

/** How often the rate is read: a pause or a new speed takes hold within this. */
const TICK_MS = 50;

const tick = () =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, TICK_MS);
	});

/** Everything a step does once its wait is over. */
function perform(
	step: DemoStep,
	deps: DemoPlayerDeps,
): Promise<unknown> | undefined {
	if (step.say) deps.onSay(step.say);
	if (step.fx) deps.onFx(step.fx);
	if (step.shot) deps.onShot(step.shot);
	if (step.fold) deps.onFold(step.fold);
	return step.call && deps.apply(step.call);
}

/**
 * Plays the steps in order, waiting `step.wait` of script time before each
 * one. A wait ends on a tick; what it overshoots comes off the next wait, so
 * the run as a whole keeps to the script's length.
 */
export function playDemo(
	steps: readonly DemoStep[],
	deps: DemoPlayerDeps,
): DemoRun {
	let stopped = false;
	let last = performance.now();
	let left = 0;

	/** Waits out `ms` of script time; false when the run was stopped. */
	const wait = async (ms: number): Promise<boolean> => {
		left += ms;
		while (left > 0 && !stopped) {
			await tick();
			const now = performance.now();
			left -= (now - last) * deps.rate();
			last = now;
		}
		return !stopped;
	};

	const finished = (async () => {
		for (const step of steps) {
			if (!(await wait(step.wait))) return false;
			// A wait of 0 returns before a stop() in the same task is seen.
			if (stopped) return false;
			await perform(step, deps);
		}
		return true;
	})();

	return {
		stop() {
			stopped = true;
		},
		finished,
	};
}
