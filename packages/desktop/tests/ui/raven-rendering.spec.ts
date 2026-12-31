import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	LOGO_FX_EVENT,
	LOGO_FX_VARIANT,
	type LogoFxVariant,
} from "../../src/mainview/lib/logoFx/constants";
import { seedSchema } from "./helpers/seed";

const STAGE = '[role="application"] > [aria-hidden="true"]';
const WATERMARK = `${STAGE} > div:first-child`;
const SCHEMA = {
	version: "1.0",
	title: "Raven rendering",
	nodes: [
		{
			id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
			title: "Root",
			status: "not-started",
		},
	],
};

// Compare actual compositor pixels, without platform-specific golden images.
// A transparent/broken mask changes no pixels; a missing mask paints a rectangle.
async function paintedFraction(page: Page, logo: Locator): Promise<number> {
	await logo.evaluate((el) => el.setAttribute("data-paint-probe", ""));
	const visible = await logo.screenshot();
	const hidden = await logo.screenshot({
		style: "[data-paint-probe] { opacity: 0 !important; }",
	});
	await logo.evaluate((el) => el.removeAttribute("data-paint-probe"));
	return page.evaluate(
		async (images) => {
			const [a, b] = await Promise.all(
				images.map(async (base64) => {
					const image = new Image();
					image.src = `data:image/png;base64,${base64}`;
					await image.decode();
					const canvas = document.createElement("canvas");
					canvas.width = image.width;
					canvas.height = image.height;
					const ctx = canvas.getContext("2d");
					if (!ctx) throw new Error("2D canvas unavailable");
					ctx.drawImage(image, 0, 0);
					return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
				}),
			);
			let changed = 0;
			for (let i = 0; i < a.length; i += 4) {
				if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) {
					changed++;
				}
			}
			return changed / (a.length / 4);
		},
		[visible.toString("base64"), hidden.toString("base64")],
	);
}

async function expectPainted(page: Page, logo: Locator): Promise<void> {
	const fraction = await paintedFraction(page, logo);
	expect(fraction, "raven must paint visible pixels").toBeGreaterThan(0.01);
	expect(fraction, "raven must retain its silhouette").toBeLessThan(0.6);
}

async function playEffect(page: Page, variant: LogoFxVariant): Promise<void> {
	const stage = page.locator(STAGE);
	await expect(stage.locator(":scope > *")).toHaveCount(1);
	// A file-open effect/cooldown may already be running. Request until accepted.
	await expect
		.poll(() =>
			stage.evaluate(
				(el, detail) => {
					window.dispatchEvent(
						new CustomEvent(detail.event, {
							detail: { variant: detail.variant },
						}),
					);
					return el.childElementCount;
				},
				{ event: LOGO_FX_EVENT, variant },
			),
		)
		.toBeGreaterThan(1);
}

test.use({ viewport: { width: 1440, height: 1080 } });

for (const contentType of ["text/html", "image/svg+xml"]) {
	test.describe(`external SVG served as ${contentType}`, () => {
		test.beforeEach(async ({ page }) => {
			// Electrobun 2.0.1's Windows WebView2 handler serves .svg as text/html.
			// Leave Vite's SVG JS modules alone: only corrupt the image response.
			await page.route(/\.svg(?:\?.*)?$/, async (route) => {
				if (route.request().resourceType() !== "image") return route.continue();
				const response = await route.fetch();
				await route.fulfill({ response, contentType });
			});
		});

		test("toolbar and welcome ravens paint", async ({ page }) => {
			await page.emulateMedia({ reducedMotion: "reduce" });
			await page.goto("/");
			await expect(
				page.getByRole("heading", { name: "RoadRaven" }),
			).toBeVisible();
			await expectPainted(
				page,
				page.locator('header [aria-hidden="true"]').first(),
			);
			await expectPainted(
				page,
				page
					.getByRole("heading", { name: "RoadRaven" })
					.locator("..")
					.locator('[aria-hidden="true"]')
					.first(),
			);
		});

		for (const mode of ["reduced motion", "effects disabled"] as const) {
			test(`watermark paints with ${mode}`, async ({ page }) => {
				await page.emulateMedia({
					reducedMotion: mode === "reduced motion" ? "reduce" : "no-preference",
				});
				await seedSchema(page, SCHEMA);
				if (mode === "effects disabled") {
					await page.evaluate(async () => {
						const path = "/store/uiStore.ts";
						const { useUiStore } = await import(path);
						useUiStore.getState().setLogoEffectsEnabled(false);
					});
				}
				await page.evaluate(
					({ event, variant }) =>
						window.dispatchEvent(
							new CustomEvent(event, { detail: { variant } }),
						),
					{ event: LOGO_FX_EVENT, variant: LOGO_FX_VARIANT.CIRCUIT_PULSE },
				);
				await expect(page.locator(`${STAGE} > *`)).toHaveCount(1);
				await expect(page.locator(WATERMARK)).toHaveCSS("opacity", "0.04");
				await expectPainted(page, page.locator(WATERMARK));
			});
		}

		test("watermark still paints after circuit pulse finishes", async ({
			page,
		}) => {
			await seedSchema(page, SCHEMA);
			const stage = page.locator(STAGE);
			await playEffect(page, LOGO_FX_VARIANT.CIRCUIT_PULSE);
			await expect(stage.locator(":scope > svg")).toHaveCount(1);
			await expect(stage.locator(":scope > *")).toHaveCount(1);
			await expectPainted(page, page.locator(WATERMARK));
		});

		test("masked logo effects paint", async ({ page }) => {
			await seedSchema(page, SCHEMA);
			const stage = page.locator(STAGE);
			await playEffect(page, LOGO_FX_VARIANT.STATUS_AURORA);
			// Exercise the real masked effect with WAAPI frozen mid-flight. Comparing
			// the effect visible/hidden keeps the base from hiding a missing layer.
			await stage.evaluate((el) => {
				for (const animation of el.getAnimations({ subtree: true })) {
					animation.pause();
					animation.currentTime = 3000;
				}
			});
			await expect(stage.locator(":scope > *")).toHaveCount(2);
			await expectPainted(page, stage.locator(":scope > div").last());
		});
	});
}
