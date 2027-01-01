import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { readFragment } from "../../src/mainview/share/openLink";
import { VIEW_URL } from "../../src/mainview/share/shareLink";
import { pack } from "../helpers/shareLink";
import { seedSchema } from "./helpers/seed";

// File > Copy Share Link… in the real renderer: the link that lands on the
// clipboard holds the open roadmap. What the viewer does with it: tests/view.

const FIXTURE = join(__dirname, "../fixtures/basic-schema.json");

// The dev server's page has no main process: the test packs in its place.
test.beforeEach(async ({ page }) => {
	await page.exposeFunction("packForTest", pack);
	await page.route("**/share/packInMain.ts*", (route) =>
		route.fulfill({
			contentType: "text/javascript",
			body: "export const packInMain = (text) => window.packForTest(text);",
		}),
	);
});

test("the File menu copies a link that holds the open roadmap", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const schema = JSON.parse(readFileSync(FIXTURE, "utf-8"));
	await seedSchema(page, schema);

	await page.getByRole("button", { name: "File", exact: true }).click();
	await page.getByRole("menuitem", { name: "Copy Share Link…" }).click();
	const dialog = page.getByRole("dialog", { name: "Copy share link" });
	await expect(dialog).toContainText("Anyone who has the link can read it");
	await dialog.getByRole("button", { name: "Copy link" }).click();
	await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();

	const link = await page.evaluate(() => navigator.clipboard.readText());
	expect(link.startsWith(VIEW_URL)).toBe(true);
	const { roadmap } = await readFragment(new URL(link).hash);
	expect(roadmap.title).toBe(schema.title);
	expect(roadmap.nodes[0].children).toHaveLength(
		schema.nodes[0].children.length,
	);

	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
});

test("on 152 cards every size is there at once, and follows a click", async ({
	page,
}) => {
	const file = join(__dirname, "../../../../samples/gsd-roadmap.json");
	await seedSchema(page, JSON.parse(readFileSync(file, "utf-8")));
	await page.getByRole("button", { name: "Share this roadmap" }).click();
	const dialog = page.getByRole("dialog", { name: "Copy share link" });
	const start = Date.now();
	await expect(dialog).toContainText(/152 cards\. [\d,]+ of 16,000/);
	const link = Date.now() - start;
	await expect(dialog).toContainText(/\d+ cards · adds [\d,]+/);
	await expect(dialog).toContainText(/\d+ cards · would add [\d,]+/);
	const sizes = Date.now() - start;
	console.log(`link ${link} ms, all sizes ${sizes} ms`);
	expect(sizes).toBeLessThan(5_000);
	await dialog.getByLabel("Include notes").uncheck();
	await expect(dialog).toContainText(/152 cards\. [23],\d+ of 16,000/);
});
