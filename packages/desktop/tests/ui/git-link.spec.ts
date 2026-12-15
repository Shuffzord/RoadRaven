import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	LINK_BRANCH_LABEL,
	LINK_PR_LABEL,
	NODE_CARD_ATTR,
	NODE_GIT_CHIP_ATTR,
} from "../../src/mainview/lib/domContract";
import { seedSchema } from "./helpers/seed";

// v0.9.3 — fill the side panel's Link fields on a node and see the chip on
// its card. Dev-server renderer through the __ROADRAVEN_TEST__ seam.

const FIXTURE = join(__dirname, "../fixtures/basic-schema.json");
const CHILD_A = "11111111-2222-4333-8444-555555555555";

const card = (page: Page, id: string) =>
	page.locator(`[${NODE_CARD_ATTR}="${id}"]`);

async function seed(page: Page): Promise<void> {
	await seedSchema(page, JSON.parse(readFileSync(FIXTURE, "utf-8")));
	await expect(page.locator(`[${NODE_CARD_ATTR}]`)).toHaveCount(3);
}

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
	a.x < b.x + b.width &&
	b.x < a.x + a.width &&
	a.y < b.y + b.height &&
	b.y < a.y + a.height;

test("filling the Link fields shows the chip on the card", async ({ page }) => {
	await seed(page);
	const chip = card(page, CHILD_A).locator(`[${NODE_GIT_CHIP_ATTR}]`);
	await expect(chip).toHaveCount(0);

	await card(page, CHILD_A).click();
	await page.getByRole("button", { name: "Edit node" }).click();

	// Keyboard only from here: type, Tab to the next field (the blur commits),
	// type, Enter. The keyboard router must stay out of the text fields.
	const branch = page.getByRole("textbox", { name: LINK_BRANCH_LABEL });
	await branch.focus();
	await page.keyboard.type("feat/link-ui");
	await page.keyboard.press("Tab");
	await expect(chip).toHaveText("feat/link-ui");
	await expect(
		page.getByRole("textbox", { name: LINK_PR_LABEL }),
	).toBeFocused();
	await page.keyboard.type("209");
	await page.keyboard.press("Enter");

	await expect(chip).toHaveText("#209");
	// Tab and Enter inside the fields did not add nodes.
	await expect(page.locator(`[${NODE_CARD_ATTR}]`)).toHaveCount(3);

	// The extra line keeps the cards apart at the default layout.
	const boxes = (await page.locator(`[${NODE_CARD_ATTR}]`).all()).map((c) =>
		c.boundingBox(),
	);
	const rects = (await Promise.all(boxes)).filter((b): b is Box => !!b);
	expect(rects).toHaveLength(3);
	for (let i = 0; i < rects.length; i++) {
		for (let j = i + 1; j < rects.length; j++) {
			expect(overlaps(rects[i], rects[j])).toBe(false);
		}
	}
});
