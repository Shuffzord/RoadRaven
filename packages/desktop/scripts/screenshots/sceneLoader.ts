import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { IntegrationEvent } from "../../../core/src/plugin";
import { idsAtDepth } from "../../src/mainview/lib/collapseTree";
import {
	NODE_CARD_ATTR,
	NODE_PLUGIN_ATTR,
	NODE_STATUS_ATTR,
} from "../../src/mainview/lib/domContract";
import {
	LOGO_FX_COOLDOWN_MS,
	LOGO_FX_EVENT,
	LOGO_FX_SOURCE,
} from "../../src/mainview/lib/logoFx/constants";
import type { BuiltFixture } from "./fixtures/index";
import { focalPosition } from "./focal";
import { qualityFromEnv } from "./quality";
import type { ScenePreset } from "./scenes";
import { visibleCardCount } from "./visible";

/** The requested quality, read once; also the output path's quality segment. */
export const CAPTURE_QUALITY = qualityFromEnv();
export const SHOWCASE_DIR = resolve(
	__dirname,
	"../../../../artifacts/showcase",
);
export const CAPTURE_DIR = resolve(SHOWCASE_DIR, "captures", CAPTURE_QUALITY);

export function capturePath(sceneId: string, themeId: string): string {
	return resolve(CAPTURE_DIR, sceneId, `${themeId}.png`);
}

/** A preset reference is an anchor name when the fixture has one, else a node id. */
export function resolveNodeRef(
	ref: string | undefined,
	fixture: BuiltFixture,
): string | undefined {
	return ref === undefined ? undefined : (fixture.anchors[ref] ?? ref);
}

/** The preset's collapse policy as the ids it folds: explicit refs, or a depth. */
function collapsedIdsOf(preset: ScenePreset, fixture: BuiltFixture): string[] {
	if (preset.collapsed) {
		return preset.collapsed.flatMap(
			(ref) => resolveNodeRef(ref, fixture) ?? [],
		);
	}
	const depth = preset.collapseDepth;
	return depth === undefined ? [] : idsAtDepth(fixture.schema.nodes, depth);
}

/**
 * Load a scene with an explicit reset of everything a previous scene can leave
 * behind: per-file view state, document, layout, collapse set, selection, theme.
 */
export async function loadScene(
	page: Page,
	preset: ScenePreset,
	fixture: BuiltFixture,
	themeId: string,
): Promise<void> {
	await page.setViewportSize(preset.viewport);
	const collapsedIds = collapsedIdsOf(preset, fixture);
	// These imports execute inside Chromium, where Vite serves the live UI modules.
	await page.evaluate(
		async ({
			schema,
			fileName,
			layout,
			knobs,
			collapsed,
			depth,
			selected,
			theme,
		}) => {
			const storePath = "/store/roadmapStore.ts";
			const viewPath = "/store/fileViewStore.ts";
			const themePath = "/store/themeStore.ts";
			const { useRoadmapStore } = await import(storePath);
			const { useFileViewStore } = await import(viewPath);
			const { useThemeStore } = await import(themePath);
			const view = useFileViewStore.getState();
			const roadmap = useRoadmapStore.getState();
			view.resetForNewFile();
			roadmap.loadSchema(schema, fileName);
			roadmap.setLayout(layout);
			// After loadSchema: a new file path resets view state inside that write.
			for (const [name, value] of Object.entries(knobs)) {
				view.setKnob(name, value);
			}
			if (collapsed) view.hydrateCollapsed(collapsed);
			else if (depth === null) view.expandAll();
			else view.collapseToDepth(depth, schema.nodes);
			roadmap.setSelectedNode(selected);
			useThemeStore.getState().setTheme(theme);
		},
		{
			schema: fixture.schema,
			fileName: `${preset.id}.json`,
			layout: preset.layout,
			knobs: preset.knobs ?? {},
			collapsed: preset.collapsed ? collapsedIds : null,
			depth: preset.collapseDepth ?? null,
			selected: resolveNodeRef(preset.selectedNode, fixture) ?? null,
			theme: themeId,
		},
	);
	await stageEventLog(page, preset, fixture);
	await expect(page.locator("html")).toHaveAttribute("data-theme", themeId);
	await expect(page.locator(`[${NODE_CARD_ATTR}]`)).toHaveCount(
		visibleCardCount(fixture.schema.nodes, new Set(collapsedIds)),
	);
}

/** The scene's event log rows, stamped back from `now`; empty without one. */
export function eventRows(
	preset: ScenePreset,
	fixture: BuiltFixture,
	now: number,
): IntegrationEvent[] {
	return (preset.eventLog?.events ?? []).map((event) => ({
		nodeId: resolveNodeRef(event.node, fixture) ?? event.node,
		status: event.status,
		source: event.source,
		timestamp: new Date(now - event.agoSec * 1000).toISOString(),
		...(event.meta ? { meta: event.meta } : {}),
	}));
}

/** The default Event API port, shown in the status bar pill while listening. */
const EVENT_API_PORT = 47921;

/**
 * Reset the event log, then open it with the scene's rows: the Event API reads
 * as listening with two producers. A scene without rows leaves it closed and off.
 */
async function stageEventLog(
	page: Page,
	preset: ScenePreset,
	fixture: BuiltFixture,
): Promise<void> {
	await page.evaluate(
		async ({ rows, heightPx, port }) => {
			const logPath = "/store/eventLogStore.ts";
			const apiPath = "/store/eventApiStore.ts";
			const { useEventLogStore } = await import(logPath);
			const { useEventApiStore } = await import(apiPath);
			const open = rows.length > 0;
			useEventApiStore.getState().setState({
				status: open ? "listening" : "off",
				port: open ? port : null,
				connectedCount: open ? 2 : 0,
			});
			useEventLogStore.setState({ rows: [], isOpen: false });
			const log = useEventLogStore.getState();
			log.clearFilters();
			log.appendEvents(rows);
			log.setDrawerHeightPx(heightPx);
			log.setOpen(open);
		},
		{
			rows: eventRows(preset, fixture, Date.now()),
			heightPx: preset.eventLog?.heightPx ?? 300,
			port: EVENT_API_PORT,
		},
	);
}

/** Every card's bounding box, serialised: the geometry the capture waits on. */
export function cardGeometry(page: Page): Promise<string> {
	return page.locator(`[${NODE_CARD_ATTR}]`).evaluateAll((cards) =>
		JSON.stringify(
			cards.map((card) => {
				const r = card.getBoundingClientRect();
				return [r.x, r.y, r.width, r.height];
			}),
		),
	);
}

/** A node card's centre as viewport percentages; null when the card is not mounted. */
export async function focalPoint(
	page: Page,
	nodeId: string,
): Promise<{ x: number; y: number } | null> {
	const card = page.locator(`[${NODE_CARD_ATTR}="${nodeId}"]`).first();
	if ((await card.count()) === 0) return null;
	const rect = await card.boundingBox();
	const viewport = page.viewportSize();
	return rect && viewport ? focalPosition(rect, viewport) : null;
}

/** The preset's attribution contract, checked against the rendered badges. */
export async function expectAttribution(
	page: Page,
	preset: ScenePreset,
): Promise<void> {
	if (preset.attribution === "none") {
		await expect(page.locator(`[${NODE_PLUGIN_ATTR}]`)).toHaveCount(0);
		return;
	}
	for (const pluginId of preset.attribution) {
		await expect(
			page.locator(`[${NODE_PLUGIN_ATTR}="${pluginId}"]`).first(),
		).toBeVisible();
	}
}

/** Fit the camera, wait for geometry to settle, then screenshot. */
export async function captureScene(
	page: Page,
	path: string,
	logoFx?: ScenePreset["logoFx"],
	statusMenuOn?: string,
): Promise<Buffer> {
	await page.evaluate(async () => {
		await document.fonts.ready;
		window.dispatchEvent(new CustomEvent("roadraven:fit-view"));
	});
	// Wait for actual rendered geometry to settle, rather than a fixed sleep.
	let previous = "";
	await expect
		.poll(async () => {
			const geometry = await cardGeometry(page);
			const settled = geometry === previous;
			previous = geometry;
			return settled;
		})
		.toBe(true);
	await expect(
		page.locator(`[${NODE_STATUS_ATTR}="completed"]`).first(),
	).toBeVisible();
	await expect(
		page.locator(`[${NODE_STATUS_ATTR}="in-progress"]`).first(),
	).toBeVisible();
	await page.mouse.move(0, 0);
	if (statusMenuOn) return captureWithStatusMenu(page, path, statusMenuOn);
	if (logoFx) return captureFrozenEffect(page, path, logoFx);
	return page.screenshot({
		path,
		animations: "disabled",
		caret: "hide",
		scale: "device",
	});
}

/**
 * Shoot with the node's context menu and its Change Status submenu open (the
 * roadmap's status list), then close both so the next scene starts clean.
 */
async function captureWithStatusMenu(
	page: Page,
	path: string,
	nodeId: string,
): Promise<Buffer> {
	const menus = page.getByRole("menu");
	try {
		await openStatusMenu(page, nodeId);
		return await page.screenshot({
			path,
			animations: "disabled",
			caret: "hide",
			scale: "device",
		});
	} finally {
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await expect(menus).toHaveCount(0);
	}
}

async function openStatusMenu(page: Page, nodeId: string): Promise<void> {
	const card = page.locator(`[${NODE_CARD_ATTR}="${nodeId}"]`).first();
	const box = await card.boundingBox();
	if (!box) throw new Error(`No card for status menu node '${nodeId}'`);
	await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2, {
		button: "right",
	});
	await page.getByRole("menuitem", { name: "Change Status" }).hover();
	await page.keyboard.press("ArrowRight");
	await expect(page.getByRole("menu", { name: "Change status" })).toBeVisible();
}

/** Longer than the player's post-effect cooldown, so the request is not dropped. */
const FX_SETTLE_MS = LOGO_FX_COOLDOWN_MS + 100;

/**
 * Play the effect with motion allowed, freeze its animations `atMs` in, and
 * shoot with `animations: "allow"` — "disabled" would fast-forward the effect
 * layer to its end state. Motion goes back to reduced afterwards, so later
 * scenes stay deterministic.
 */
async function captureFrozenEffect(
	page: Page,
	path: string,
	logoFx: NonNullable<ScenePreset["logoFx"]>,
): Promise<Buffer> {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	try {
		await page.waitForTimeout(FX_SETTLE_MS);
		await page.evaluate(
			({ event, variant, source }) => {
				window.dispatchEvent(
					new CustomEvent(event, { detail: { variant, source } }),
				);
			},
			{
				event: LOGO_FX_EVENT,
				variant: logoFx.variant,
				source: LOGO_FX_SOURCE.ACTION,
			},
		);
		await page.waitForTimeout(logoFx.atMs);
		await page.evaluate(() => {
			for (const animation of document.getAnimations()) animation.pause();
		});
		return await page.screenshot({
			path,
			animations: "allow",
			caret: "hide",
			scale: "device",
		});
	} finally {
		// A paused effect never ends on its own: finish it so the player frees the
		// stage and the effect layers are removed before the next scene loads.
		await page.evaluate(() => {
			for (const animation of document.getAnimations()) animation.finish();
		});
		await page.emulateMedia({ reducedMotion: "reduce" });
	}
}
