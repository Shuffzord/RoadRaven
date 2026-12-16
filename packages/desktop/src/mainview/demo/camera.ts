import { NODE_CARD_ATTR } from "../lib/domContract";
import type { ScreenRect } from "../lib/viewportMath";
import type { DemoShot } from "./script";

/**
 * The demo's own camera: a CSS transform on the whole canvas, on top of the
 * app's pan and zoom. The app stops at 100%, which is too far away to read a
 * card in a recording; this goes closer without touching the app.
 */
export interface Camera {
	x: number;
	y: number;
	k: number;
}

/** The whole canvas, untouched. The app's own fit only measures right here. */
export const WIDE: Camera = { x: 0, y: 0, k: 1 };

/** The closest shot: one card fills about a third of a laptop screen. */
const MAX_ZOOM = 2.2;
/** How much of the stage the framed cards may take. */
const FILL = 0.6;

/**
 * The camera that frames `cards` in a stage of `width` x `height`, with the
 * cards given in the stage's own coordinates (see unzoom). It never zooms out
 * past the whole stage and never shows what lies beyond its edges.
 */
export function frame(
	cards: readonly ScreenRect[],
	width: number,
	height: number,
): Camera {
	if (cards.length === 0) return WIDE;
	const left = Math.min(...cards.map((c) => c.left));
	const right = Math.max(...cards.map((c) => c.right));
	const top = Math.min(...cards.map((c) => c.top));
	const bottom = Math.max(...cards.map((c) => c.bottom));
	const k = Math.max(
		1,
		Math.min(
			MAX_ZOOM,
			(width * FILL) / (right - left),
			(height * FILL) / (bottom - top),
		),
	);
	const within = (offset: number, size: number): number =>
		Math.min(0, Math.max(size * (1 - k), offset));
	return {
		x: within(width / 2 - (k * (left + right)) / 2, width),
		y: within(height / 2 - (k * (top + bottom)) / 2, height),
		k,
	};
}

/** A box measured on screen under `camera`, back in the stage's coordinates. */
export function unzoom(
	rect: ScreenRect,
	stage: ScreenRect,
	camera: Camera,
): ScreenRect {
	const x = (v: number): number => (v - stage.left - camera.x) / camera.k;
	const y = (v: number): number => (v - stage.top - camera.y) / camera.k;
	return {
		left: x(rect.left),
		right: x(rect.right),
		top: y(rect.top),
		bottom: y(rect.bottom),
	};
}

/**
 * The camera that frames the cards `ids` inside `layer`, the element the
 * camera transforms. Measured under whatever transform the layer has right
 * now, which in the middle of a move is not yet the last target.
 */
function frameCards(layer: HTMLElement, ids: readonly string[]): Camera {
	const now = new DOMMatrixReadOnly(getComputedStyle(layer).transform);
	const live: Camera = { x: now.e, y: now.f, k: now.a };
	const width = layer.offsetWidth;
	const height = layer.offsetHeight;
	// The layer's origin is the stage's, moved by the camera.
	const box = layer.getBoundingClientRect();
	const left = box.left - live.x;
	const top = box.top - live.y;
	const stage = { left, top, right: left + width, bottom: top + height };
	const cards = [...layer.querySelectorAll(`[${NODE_CARD_ATTR}]`)]
		.filter((card) => ids.includes(card.getAttribute(NODE_CARD_ATTR) ?? ""))
		.map((card) => unzoom(card.getBoundingClientRect(), stage, live));
	return frame(cards, width, height);
}

/** The camera for one of the script's shots. */
export function shotCamera(layer: HTMLElement | null, shot: DemoShot): Camera {
	return layer && shot !== "wide" ? frameCards(layer, shot) : WIDE;
}
