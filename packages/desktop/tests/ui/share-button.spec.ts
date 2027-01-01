import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { seedSchema } from "./helpers/seed";

// The top bar's Share button: in sight, reachable with Tab, and never on top
// of its neighbours where the bar has room for them.

const FIXTURE = join(__dirname, "../fixtures/basic-schema.json");

test("Share is in the bar, with its word while there is room", async ({
	page,
}) => {
	await seedSchema(page, JSON.parse(readFileSync(FIXTURE, "utf-8")));
	const share = page.getByRole("button", { name: "Share this roadmap" });
	const search = page.getByRole("textbox", { name: "Search nodes" });
	const events = page.getByRole("button", { name: "Toggle event log drawer" });

	// A long name gives way; it never pushes Share under its neighbours.
	await page.evaluate(async () => {
		const { useRoadmapStore } = await import(
			"/store/roadmapStore.ts" as string
		);
		useRoadmapStore.setState({
			filePath: "/x/a-rather-long-roadmap-name-for-the-bar.json",
			isUntitled: false,
		});
	});

	for (const [width, hasWord] of [
		[1280, true],
		[1024, true],
		[1023, false],
		[900, false],
	] as const) {
		await page.setViewportSize({ width, height: 600 });
		await expect(share.getByText("Share")).toBeVisible({ visible: hasWord });
		const [a, b, c] = await Promise.all(
			[share, search, events].map((l) => l.boundingBox()),
		);
		if (!a || !b || !c) throw new Error("the bar is not drawn");
		expect(a.x + a.width, `${width}`).toBeLessThanOrEqual(b.x);
		expect(b.x + b.width, `${width}`).toBeLessThanOrEqual(c.x + 1);
	}

	// Tab alone: from the document chip, the next stop.
	await page.getByRole("button", { name: /^Current file/ }).focus();
	await page.keyboard.press("Tab");
	await expect(share).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("dialog", { name: "Copy share link" }),
	).toBeVisible();
});
