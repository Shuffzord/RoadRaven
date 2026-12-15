import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	LINK_BRANCH_LABEL,
	LINK_PR_LABEL,
	NODE_CARD_ATTR,
	NODE_GIT_CHIP_ATTR,
	openPullRequestLabel,
} from "../../src/mainview/lib/domContract";
import { seedSchema } from "./helpers/seed";

// v0.9.3 — fill the side panel's Link fields on a node and see the chip on
// its card: a pasted pull request link becomes a clickable pill. Dev-server
// renderer through the __ROADRAVEN_TEST__ seam.

const FIXTURE = join(__dirname, "../fixtures/basic-schema.json");
const CHILD_A = "11111111-2222-4333-8444-555555555555";

const PR_LINK = "https://github.com/acme/app/pull/209";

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

test("a pasted pull request link shows a clickable pill on the card", async ({
	page,
}) => {
	await seed(page);
	const chip = card(page, CHILD_A).locator(`[${NODE_GIT_CHIP_ATTR}]`);
	await expect(chip).toHaveCount(0);
	const heightWithout = (await card(page, CHILD_A).boundingBox())?.height;

	await card(page, CHILD_A).click();
	await page.getByRole("button", { name: "Edit node" }).click();

	// Keyboard only from here: type, Enter or Tab (the blur commits). The
	// keyboard router must stay out of the text fields.
	const pr = page.getByRole("textbox", { name: LINK_PR_LABEL });
	const branch = page.getByRole("textbox", { name: LINK_BRANCH_LABEL });
	await branch.focus();
	await page.keyboard.type("feat/link-ui");
	await page.keyboard.press("Enter");
	await expect(chip).toHaveText("feat/link-ui");
	// The plain chip line: the height a card had with today's `#209` line.
	const heightLine = (await card(page, CHILD_A).boundingBox())?.height;

	await pr.focus();
	await page.keyboard.type(`${PR_LINK}/files`);
	await page.keyboard.press("Tab");
	await expect(branch).toBeFocused();
	await expect(pr).toHaveValue(PR_LINK);

	const pill = card(page, CHILD_A).getByRole("button", {
		name: openPullRequestLabel("acme/app", 209),
	});
	await expect(pill).toHaveText("#209");
	await expect(pill).toHaveAttribute(NODE_GIT_CHIP_ATTR, "");
	await expect(pill).toHaveAttribute("title", PR_LINK);
	await expect(pill.locator('svg[aria-hidden="true"]')).toHaveCount(1);
	// Big enough to find at a glance: the mark at 16px, the pill at least 20px.
	// CSS px, not boundingBox(): the canvas draws the cards scaled.
	const size = (el: Element) => {
		const s = getComputedStyle(el);
		return {
			width: Number.parseFloat(s.width),
			height: Number.parseFloat(s.height),
		};
	};
	expect((await pill.evaluate(size)).height).toBeGreaterThanOrEqual(20);
	expect(await pill.locator("svg").evaluate(size)).toEqual({
		width: 16,
		height: 16,
	});
	// Tab and Enter inside the fields did not add nodes.
	await expect(page.locator(`[${NODE_CARD_ATTR}]`)).toHaveCount(3);

	// The bigger pill adds at most 7px over the plain line it replaces.
	const heightPill = (await card(page, CHILD_A).boundingBox())?.height;
	test.info().annotations.push({
		type: "card height (px)",
		description: `no link ${heightWithout}, line ${heightLine}, pill ${heightPill}`,
	});
	expect(heightPill).toBeLessThanOrEqual((heightLine ?? 0) + 7);

	// Outside Electrobun there is no RPC to watch; the click must stay the
	// pill's own (no navigation, the panel keeps the node).
	const url = page.url();
	await pill.click();
	expect(page.url()).toBe(url);
	await expect(pr).toHaveValue(PR_LINK);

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
