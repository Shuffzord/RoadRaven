import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	CHECK_SECTION_LABEL,
	DONE_ANYWAY_LABEL,
	NODE_CARD_ATTR,
	NODE_PROOF_ATTR,
} from "../../src/mainview/lib/domContract";
import { seedSchema } from "./helpers/seed";

// Node checks (docs/node-proof.md) in the real window: the card's proof line,
// the side panel's Check section, and the question before a node without proof
// is marked done. The dev server has no main process, so every check is
// "unavailable".

const FIXTURE = join(__dirname, "../fixtures/basic-schema.json");
const CHECKED = "11111111-2222-4333-8444-555555555555";
const UNCHECKED = "22222222-3333-4444-8555-666666666666";

const proof = (page: Page, id: string) =>
	page.locator(`[${NODE_CARD_ATTR}="${id}"] [${NODE_PROOF_ATTR}]`);

test.beforeEach(async ({ page }) => {
	const schema = JSON.parse(readFileSync(FIXTURE, "utf-8"));
	schema.nodes[0].children[0].check = { run: ["bun", "run", "test"] };
	await seedSchema(page, schema);
	await expect(page.locator(`[${NODE_CARD_ATTR}]`)).toHaveCount(3);
});

async function markDone(page: Page, id: string): Promise<void> {
	await page.locator(`[${NODE_CARD_ATTR}="${id}"]`).click({ button: "right" });
	await page.getByRole("menuitem", { name: "Change Status" }).click();
	await page.getByRole("menuitem", { name: "Completed" }).click();
}

test("the card and the side panel show the check", async ({ page }) => {
	const line = proof(page, CHECKED);
	await expect(line).toHaveText("⚠ Check cannot run");
	await expect(line).toHaveAttribute(NODE_PROOF_ATTR, "unavailable");
	await expect(proof(page, UNCHECKED)).toHaveCount(0);

	await page.locator(`[${NODE_CARD_ATTR}="${CHECKED}"]`).click();
	const section = page.getByRole("region", { name: CHECK_SECTION_LABEL });
	await expect(section).toContainText("bun run test");
	await expect(section.getByRole("status")).toHaveText("⚠ Check cannot run");

	// A reason can start with a file name, so it is drawn as it is written.
	const drawn = await section
		.getByText("checks run in the RoadRaven app only")
		.evaluate((el) => [
			getComputedStyle(el).textTransform,
			getComputedStyle(el, "::first-letter").textTransform,
		]);
	expect(drawn).toEqual(["none", "none"]);
});

test("done from the context menu asks first; Cancel keeps the status, Mark done anyway sets it", async ({
	page,
}) => {
	const line = proof(page, CHECKED);
	const dialog = page.getByRole("dialog");

	await markDone(page, CHECKED);
	await expect(dialog).toContainText("A: ⚠ Check cannot run");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toHaveCount(0);
	await expect(line).toHaveText("⚠ Check cannot run");

	await markDone(page, CHECKED);
	await dialog.getByRole("button", { name: DONE_ANYWAY_LABEL }).click();
	await expect(dialog).toHaveCount(0);
	await expect(line).toHaveText("⚠ Done without proof");
});

test("a node that no check guards is done without a question", async ({
	page,
}) => {
	await markDone(page, UNCHECKED);
	await expect(
		page.locator(`[${NODE_CARD_ATTR}="${UNCHECKED}"]`),
	).toContainText(/completed/i);
	await expect(page.getByRole("dialog")).toHaveCount(0);
});
