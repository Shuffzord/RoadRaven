import { expect, type Page, test } from "@playwright/test";
import {
	EDIT_STATUSES_LABEL,
	NODE_CARD_ATTR,
	NODE_PROGRESS_ATTR,
	NODE_STATUS_ATTR,
	NODE_STATUS_CATEGORY_ATTR,
	STATUS_LIST_TITLE,
} from "../../src/mainview/lib/domContract";
import { seedSchema } from "./helpers/seed";

// st-verify scenarios 2 and 3: statuses per roadmap in the real renderer
// (Vite dev server, __ROADRAVEN_TEST__ seam). A new roadmap offers the
// five-status set and walks through it by picker and number keys; a roadmap
// with its own waiting status ("parked") shows, writes and counts it.

const cards = (page: Page) => page.locator(`[${NODE_CARD_ATTR}]`);
const card = (page: Page, id: string) =>
	page.locator(`[${NODE_CARD_ATTR}="${id}"]`);
const stripe = (c: ReturnType<typeof card>) =>
	c.evaluate((el) =>
		(el as HTMLElement).style.getPropertyValue("--node-stripe-color"),
	);

async function expectStatus(
	c: ReturnType<typeof card>,
	status: string,
	category: string,
	label: string,
) {
	await expect(c).toHaveAttribute(NODE_STATUS_ATTR, status);
	await expect(c).toHaveAttribute(NODE_STATUS_CATEGORY_ATTR, category);
	await expect(c).toContainText(label);
}

test("scenario 2: a new roadmap offers the five statuses and a node walks them by picker and number keys", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("button", { name: "New Roadmap" }).click();
	await expect(cards(page)).toHaveCount(1);
	await page.keyboard.press("Escape");
	const root = cards(page).first();
	await expectStatus(root, "not-started", "open", "Not Started");
	const colours: Record<string, string> = { open: await stripe(root) };

	// The picker lists the roadmap's statuses in config order.
	await root.click();
	await page.getByRole("button", { name: "Edit node" }).click();
	await page.getByRole("button", { name: "Status" }).click();
	// The current one carries a check mark after its label.
	await expect(page.getByRole("menuitemradio")).toHaveText([
		/^Not Started/,
		/^Building/,
		/^Review/,
		/^Blocked/,
		/^Completed/,
	]);
	await page.getByRole("menuitemradio", { name: "Building" }).click();
	await expectStatus(root, "building", "active", "Building");
	colours.building = await stripe(root);

	// Number keys: the nth status of this roadmap.
	await root.click();
	await page.keyboard.press("3");
	await expectStatus(root, "review", "active", "Review");
	colours.review = await stripe(root);
	await page.keyboard.press("4");
	await expectStatus(root, "blocked", "waiting", "Blocked");
	colours.waiting = await stripe(root);
	await page.keyboard.press("3");
	await expectStatus(root, "review", "active", "Review");
	expect(await stripe(root)).toBe(colours.review);
	await page.keyboard.press("5");
	await expectStatus(root, "completed", "done", "Completed");
	colours.done = await stripe(root);

	test.info().annotations.push({
		type: "stripe colours",
		description: JSON.stringify(colours),
	});
	// The card colour follows the category: open, active, waiting and done differ.
	const byCategory = [
		colours.open,
		colours.building,
		colours.waiting,
		colours.done,
	];
	for (const c of byCategory) expect(c).not.toBe("");
	expect(new Set(byCategory).size).toBe(4);
});

const PARKED_ROADMAP = {
	version: "1.0",
	title: "Parked",
	statusConfig: [
		{ id: "not-started", label: "Not Started", category: "open" },
		{ id: "in-progress", label: "In Progress", category: "active" },
		{ id: "parked", label: "Parked", color: "#8a6d3b", category: "waiting" },
		{ id: "completed", label: "Completed", category: "done" },
	],
	nodes: [
		{
			id: "root",
			title: "Root",
			status: "in-progress",
			children: [
				{ id: "a", title: "Alpha", status: "parked" },
				{ id: "b", title: "Beta", status: "completed" },
				{ id: "c", title: "Gamma", status: "not-started" },
			],
		},
	],
};

test("scenario 3: a custom waiting status shows with its label and colour, is writable and counts as not done", async ({
	page,
}) => {
	await seedSchema(page, PARKED_ROADMAP);
	await expect(cards(page)).toHaveCount(4);
	const root = card(page, "root");
	const progress = root.locator(`[${NODE_PROGRESS_ATTR}]`);

	await expectStatus(card(page, "a"), "parked", "waiting", "Parked");
	const parked = await stripe(card(page, "a"));
	expect(parked).not.toBe("");
	expect(parked).not.toBe(await stripe(card(page, "c")));
	// Parked is not done: one of three children.
	await expect(progress).toContainText("1 / 3 done");

	// The picker offers it; the number key writes it.
	await card(page, "c").click();
	await page.getByRole("button", { name: "Edit node" }).click();
	await page.getByRole("button", { name: "Status" }).click();
	await expect(
		page.getByRole("menuitemradio", { name: "Parked" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await card(page, "c").click();
	await page.keyboard.press("3");
	await expectStatus(card(page, "c"), "parked", "waiting", "Parked");
	expect(await stripe(card(page, "c"))).toBe(parked);
	await expect(progress).toContainText("1 / 3 done");

	await page.keyboard.press("4");
	await expectStatus(card(page, "c"), "completed", "done", "Completed");
	await expect(progress).toContainText("2 / 3 done");
});

// st-entry: the status list window, reached from the node menu.

test("scenario 4: Change Status → Edit statuses… opens the roadmap's status list, Escape closes it", async ({
	page,
}) => {
	await seedSchema(page, PARKED_ROADMAP);
	await expect(cards(page)).toHaveCount(4);

	await card(page, "a").click({ button: "right" });
	await page.getByRole("menuitem", { name: "Change Status" }).click();
	await page.getByRole("menuitem", { name: EDIT_STATUSES_LABEL }).click();

	const dialog = page.getByRole("dialog", { name: STATUS_LIST_TITLE });
	await expect(dialog).toBeVisible();
	await expect(dialog.locator("tbody tr")).toHaveText([
		/Not Started\s*not-started\s*open\s*1/,
		/In Progress\s*in-progress\s*active\s*2/,
		/Parked\s*parked\s*waiting\s*3/,
		/Completed\s*completed\s*done\s*4/,
	]);
	// Opened from a menu item: focus is inside the window, not on a card.
	await expect
		.poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
		.toBe(true);

	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	// Nothing left blocking the canvas: the body takes pointer events and a
	// card takes a click and a number key.
	expect(
		await page.evaluate(() => getComputedStyle(document.body).pointerEvents),
	).not.toBe("none");
	await card(page, "c").click();
	await page.keyboard.press("4");
	await expectStatus(card(page, "c"), "completed", "done", "Completed");
});
