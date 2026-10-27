// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	LOGO_FX_COOLDOWN_MS,
	LOGO_FX_VARIANT,
} from "../../../src/mainview/lib/logoFx/constants";
import {
	BIT_DRIFT_MS,
	LOGO_FX_EFFECTS,
} from "../../../src/mainview/lib/logoFx/effects";
import { createLogoFxPlayer } from "../../../src/mainview/lib/logoFx/player";

const BIT_DRIFT = LOGO_FX_VARIANT.BIT_DRIFT;
const MARGIN_MS = 100;

function makeStage(): HTMLElement {
	const stage = document.createElement("div");
	stage.appendChild(document.createElement("div"));
	document.body.appendChild(stage);
	return stage;
}

/** Frames driven by hand: `tick(ms)` advances the clock and fires pending frames. */
function stubFrames(deliver: boolean): void {
	let cb: FrameRequestCallback | null = null;
	vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => {
		if (deliver) cb = f;
		return 1;
	});
	vi.stubGlobal("cancelAnimationFrame", () => {
		cb = null;
	});
	if (deliver) {
		// Self-pumping rAF: every 16ms of fake time runs the pending frame.
		const pump = (): void => {
			const f = cb;
			cb = null;
			f?.(performance.now());
			setTimeout(pump, 16);
		};
		setTimeout(pump, 16);
	}
}

beforeEach(() => {
	Object.defineProperty(Element.prototype, "animate", {
		configurable: true,
		writable: true,
		value: () => ({}),
	});
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
		() =>
			({
				setTransform: vi.fn(),
				clearRect: vi.fn(),
				fillRect: vi.fn(),
				isPointInPath: () => true,
			}) as unknown as CanvasRenderingContext2D,
	);
	vi.stubGlobal("Path2D", class {});
	vi.useFakeTimers({
		toFake: ["setTimeout", "clearTimeout", "performance"],
	});
});

afterEach(() => {
	delete (Element.prototype as { animate?: unknown }).animate;
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

describe("bit drift deadline", () => {
	it("ends on time and removes its layer when no frame is ever delivered", async () => {
		stubFrames(false);
		const stage = makeStage();
		const handle = LOGO_FX_EFFECTS[BIT_DRIFT](stage);
		expect(stage.childElementCount).toBe(2);
		let settled = 0;
		void handle.finished.then(() => settled++);

		await vi.advanceTimersByTimeAsync(BIT_DRIFT_MS + MARGIN_MS);

		expect(settled).toBe(1);
		expect(stage.childElementCount).toBe(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("still settles once when frames run normally", async () => {
		stubFrames(true);
		const stage = makeStage();
		const handle = LOGO_FX_EFFECTS[BIT_DRIFT](stage);
		let settled = 0;
		void handle.finished.then(() => settled++);

		await vi.advanceTimersByTimeAsync(BIT_DRIFT_MS + MARGIN_MS);

		expect(settled).toBe(1);
		expect(stage.childElementCount).toBe(1);
		// Only the frame pump of this test may remain; the effect leaves no timer.
		vi.clearAllTimers();
	});

	it("cancel() before the deadline settles once and leaves no timer", async () => {
		stubFrames(false);
		const stage = makeStage();
		const handle = LOGO_FX_EFFECTS[BIT_DRIFT](stage);
		let settled = 0;
		void handle.finished.then(() => settled++);

		handle.cancel();
		handle.cancel();
		await vi.advanceTimersByTimeAsync(0);

		expect(settled).toBe(1);
		expect(stage.childElementCount).toBe(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("frees the player so a later priority-1 request is accepted", async () => {
		stubFrames(false);
		const stage = makeStage();
		const player = createLogoFxPlayer({
			run: (v) => LOGO_FX_EFFECTS[v](stage),
			now: () => performance.now(),
			reducedMotion: () => false,
			enabled: () => true,
		});
		expect(player.request(BIT_DRIFT)).toBe(true);
		expect(player.request(LOGO_FX_VARIANT.SHIMMER)).toBe(false);

		await vi.advanceTimersByTimeAsync(
			BIT_DRIFT_MS + MARGIN_MS + LOGO_FX_COOLDOWN_MS,
		);

		expect(player.current()).toBeNull();
		expect(player.request(LOGO_FX_VARIANT.SHIMMER)).toBe(true);
	});
});
