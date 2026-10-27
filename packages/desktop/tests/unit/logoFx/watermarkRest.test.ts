// @vitest-environment jsdom
// pi-wm — the base watermark (the stage's first child) is never hidden,
// re-styled or left covered by a logo effect: whatever way the effect ends,
// the stage is back to exactly the markup it had before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	LOGO_FX_VARIANT,
	type LogoFxVariant,
} from "../../../src/mainview/lib/logoFx/constants";
import { LOGO_FX_EFFECTS } from "../../../src/mainview/lib/logoFx/effects";
import { createLogoFxPlayer } from "../../../src/mainview/lib/logoFx/player";

const VARIANTS = Object.values(LOGO_FX_VARIANT) as LogoFxVariant[];

interface Call {
	target: Element;
	keyframes: Keyframe[];
	options: KeyframeAnimationOptions | number | undefined;
	finish: () => void;
}

let calls: Call[] = [];

/** WAAPI stand-in: records each animate() call; finish()/cancel() settle it. */
function installAnimate(): void {
	calls = [];
	Element.prototype.animate = function (
		this: Element,
		keyframes: Keyframe[],
		options?: KeyframeAnimationOptions | number,
	) {
		const ctl = { done: (): void => undefined, abort: (): void => undefined };
		const finished = new Promise((res, rej) => {
			ctl.done = () => res(undefined);
			ctl.abort = () => rej(new DOMException("cancelled", "AbortError"));
		});
		calls.push({ target: this, keyframes, options, finish: ctl.done });
		return { finished, cancel: ctl.abort } as unknown as Animation;
	} as typeof Element.prototype.animate;
}

/** Canvas's stage: the masked base watermark first, exactly as rendered. */
function stageWithBase(): { stage: HTMLElement; markup: string } {
	const stage = document.createElement("div");
	stage.innerHTML =
		'<div class="absolute inset-0 opacity-[0.04] bg-rv-text-primary" style="mask-image: url(raven.svg);"></div>';
	document.body.append(stage);
	return { stage, markup: stage.innerHTML };
}

beforeEach(() => {
	installAnimate();
	vi.stubGlobal(
		"Path2D",
		class {
			// jsdom has none; Bit drift only hit-tests with it.
		},
	);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
		() =>
			({
				setTransform: vi.fn(),
				clearRect: vi.fn(),
				fillRect: vi.fn(),
				isPointInPath: () => true,
			}) as unknown as CanvasRenderingContext2D,
	);
	vi.useFakeTimers({
		toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
	});
});

afterEach(() => {
	delete (Element.prototype as { animate?: unknown }).animate;
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

describe("base watermark after a logo effect", () => {
	it.each(
		VARIANTS,
	)("%s: finishing leaves only the untouched base", async (v) => {
		const { stage, markup } = stageWithBase();
		const handle = LOGO_FX_EFFECTS[v](stage);

		for (const c of calls) c.finish();
		vi.advanceTimersByTime(10_000);
		await handle.finished;

		expect(stage.innerHTML).toBe(markup);
	});

	it.each(
		VARIANTS,
	)("%s: cancel mid-play, then a late finish, leaves only the untouched base", async (v) => {
		const { stage, markup } = stageWithBase();
		const handle = LOGO_FX_EFFECTS[v](stage);
		vi.advanceTimersByTime(300);

		handle.cancel();
		for (const c of calls) c.finish();
		handle.cancel();
		await handle.finished;

		expect(stage.innerHTML).toBe(markup);
	});

	it("glitch moves the base sideways only: no opacity, no fill that would persist", () => {
		const { stage } = stageWithBase();
		const base = stage.firstElementChild;
		LOGO_FX_EFFECTS[LOGO_FX_VARIANT.GLITCH](stage);

		const onBase = calls.filter((c) => c.target === base);
		expect(onBase).toHaveLength(1);
		const [{ keyframes, options }] = onBase;
		for (const k of keyframes) {
			expect(Object.keys(k).sort()).toEqual(["easing", "transform"]);
		}
		expect(typeof options === "object" ? options.fill : undefined).toBe(
			undefined,
		);
	});

	it.each(
		VARIANTS.filter((v) => v !== LOGO_FX_VARIANT.GLITCH),
	)("glitch pre-empting %s leaves only the untouched base", async (v) => {
		const { stage, markup } = stageWithBase();
		const player = createLogoFxPlayer({
			run: (variant) => LOGO_FX_EFFECTS[variant](stage),
			now: () => performance.now(),
			reducedMotion: () => false,
			enabled: () => true,
		});

		expect(player.request(v)).toBe(true);
		expect(player.request(LOGO_FX_VARIANT.GLITCH)).toBe(true);
		for (const c of calls) c.finish();
		vi.advanceTimersByTime(10_000);
		// setTimeout is real here: let every settled promise chain run.
		await new Promise((r) => setTimeout(r, 0));

		expect(player.current()).toBe(null);
		expect(stage.innerHTML).toBe(markup);
	});
});
