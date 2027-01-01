import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { readFragment, VIEW_URL } from "../../src/mainview/share/shareLink";
import { seedSchema } from "./helpers/seed";

// File > Copy Share Link… in the real renderer: the link that lands on the
// clipboard holds the open roadmap. What the viewer does with it: tests/view.

const FIXTURE = join(__dirname, "../fixtures/basic-schema.json");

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
