import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../packages/core/src/schema";
import { readers } from "../../../../plugins/claude-code/src/plans/readers/index";
import { createPlanSync } from "../../../../plugins/claude-code/src/plans/watch";
import type { CheckState } from "../../../../shared/checks";
import {
	NODE_CARD_ATTR,
	NODE_STATUS_ATTR,
} from "../../src/mainview/lib/domContract";
import {
	makeShareLink,
	type ShareChoice,
	VIEW_URL,
} from "../../src/mainview/share/shareLink";

const SAMPLES = join(__dirname, "../../../../samples");
const EVERYTHING: ShareChoice = { notes: true, checks: true, data: true };
const CARD = `[${NODE_CARD_ATTR}]`;
const ADDRESS = "https://files.example/roadmap.json";
const COMMIT = "4be1c0d4be1c0d4be1c0d4be1c0d4be1c0d4be1c";

const parse = (path: string): RoadmapSchema =>
	RoadmapSchemaSchema.parse(JSON.parse(readFileSync(path, "utf8")));
const flat = (nodes: RoadmapNode[]): RoadmapNode[] =>
	nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);

/** What every page here has to keep: only its own files, nothing executed. */
const outside = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
	const requests: string[] = [];
	outside.set(page, requests);
	page.on("request", (r) => {
		const url = new URL(r.url());
		if (url.hostname !== "localhost" && /^https?:/.test(url.protocol))
			requests.push(r.url());
	});
	page.on("dialog", (d) => {
		requests.push(`dialog: ${d.message()}`);
		void d.dismiss();
	});
});

const openLink = (page: Page, link: string) =>
	page.goto(link.replace(VIEW_URL, ""));

async function open(
	page: Page,
	doc: RoadmapSchema,
	choice = EVERYTHING,
	states: Record<string, CheckState> = {},
): Promise<string> {
	const { link, length } = await makeShareLink(doc, states, choice);
	expect(link, `${length} characters`).not.toBeNull();
	await openLink(page, link as string);
	await expect(page.locator(CARD).first()).toBeVisible();
	return link as string;
}

/** Serves `body` at ADDRESS, as a host that lets other pages read it. */
const host = (page: Page, body: string, headers = {}) =>
	page.route(ADDRESS, (route) =>
		route.fulfill({
			body,
			headers: { "access-control-allow-origin": "*", ...headers },
		}),
	);

async function openAddress(page: Page, doc: RoadmapSchema): Promise<void> {
	await host(page, JSON.stringify(doc));
	await page.goto(`?url=${encodeURIComponent(ADDRESS)}`);
	await expect(page.locator(CARD).first()).toBeVisible();
}

/** The roadmap the page holds, as its own Download button gives it. */
async function downloaded(page: Page): Promise<unknown> {
	const waiting = page.waitForEvent("download");
	await page.getByRole("button", { name: "Download roadmap.json" }).click();
	const file = await waiting;
	expect(file.suggestedFilename()).toBe("roadmap.json");
	return JSON.parse(readFileSync(await file.path(), "utf8"));
}

function expected({ revision: _, ...doc }: RoadmapSchema): unknown {
	const bare = ({ $ref: __, children, ...node }: RoadmapNode): unknown => ({
		...node,
		...(children && { children: children.map(bare) }),
	});
	return JSON.parse(JSON.stringify({ ...doc, nodes: doc.nodes.map(bare) }));
}

/** Every card on the canvas says what its node says, notes included. */
async function expectSameOnCanvas(page: Page, doc: RoadmapSchema) {
	const shown = await page.locator(CARD).evaluateAll(
		(cards, [id, status]) =>
			cards.map((c) => ({
				id: c.getAttribute(id),
				title: c.getAttribute("aria-label"),
				status: c.getAttribute(status),
				children: Number(
					c.querySelector("button[aria-expanded], button[aria-label$=subtree]")
						?.textContent || 0,
				),
			})),
		[NODE_CARD_ATTR, NODE_STATUS_ATTR],
	);
	const nodes = flat(doc.nodes);
	const byId = (a: { id: string | null }, b: { id: string | null }) =>
		String(a.id).localeCompare(String(b.id));
	expect(shown.sort(byId)).toEqual(
		nodes
			.map(({ id, title, status, children }) => ({
				id,
				title,
				status,
				children: children?.length ?? 0,
			}))
			.sort(byId),
	);
}

const samples = readdirSync(SAMPLES).filter((f) => f.endsWith(".json"));
for (const file of samples) {
	test(`samples/${file} is shown as it was shared`, async ({ page }) => {
		const doc = parse(join(SAMPLES, file));
		const inLink = (await makeShareLink(doc, {}, EVERYTHING)).link !== null;
		// gsd-roadmap is over the limit for a link: it goes by address.
		expect(inLink).toBe(file !== "gsd-roadmap.json");
		await (inLink ? open(page, doc) : openAddress(page, doc));
		await expectSameOnCanvas(page, doc);
		expect(await downloaded(page)).toEqual(expected(doc));
		expect(outside.get(page)).toEqual(inLink ? [] : [ADDRESS]);
	});
}

for (const plan of readdirSync(join(SAMPLES, "fixtures/plans"))) {
	test(`the ${plan} plan view is shown as it was shared`, async ({ page }) => {
		const out = join(mkdtempSync(join(tmpdir(), "rr-view-")), "plans.json");
		createPlanSync(join(SAMPLES, "fixtures/plans", plan), readers, out).sync();
		const doc = parse(out);
		await open(page, doc);
		await expectSameOnCanvas(page, doc);
		expect(await downloaded(page)).toEqual(expected(doc));
		expect(outside.get(page)).toEqual([]);
	});
}

test("a card opens with its notes, folds, and nothing can be edited", async ({
	page,
}) => {
	const doc = parse(join(SAMPLES, "getting-started.json"));
	await open(page, doc);
	const noted = flat(doc.nodes).find((n) => n.notes) as RoadmapNode;
	await page.locator(`[${NODE_CARD_ATTR}="${noted.id}"]`).click();
	const panel = page.getByRole("complementary", { name: "Node details" });
	await expect(panel.locator(".markdown-notes")).toBeVisible();
	await page.keyboard.press("e");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Delete");
	await page.keyboard.press("F2");
	await page.locator(`[${NODE_CARD_ATTR}="${noted.id}"]`).dblclick();
	await expect(page.getByRole("textbox")).toHaveCount(0);
	expect(await downloaded(page)).toEqual(expected(doc));
	await page.locator(`${CARD} button`).first().click();
	await expect(page.locator(CARD)).toHaveCount(1);
});

test.describe("about this view", () => {
	const doc: RoadmapSchema = {
		version: "1.0",
		title: "T",
		nodes: [
			{
				id: "a",
				title: "A",
				status: "completed",
				notes: "![chart](https://evil.example/x.png)",
				metadata: { agent: "x" },
				check: { run: ["bun", "test"] },
				children: [{ id: "b", title: "B", status: "blocked", $ref: "b.json" }],
			},
		],
	};
	const states: Record<string, CheckState> = {
		a: { nodeId: "a", state: "passed", commit: COMMIT },
	};
	const panel = (page: Page) =>
		page.getByRole("region", { name: "About this view" });

	test("lists what is true for this link", async ({ page }) => {
		await open(page, doc, EVERYTHING, states);
		await expect(panel(page)).toContainText("It does not update");
		await expect(panel(page)).toContainText("what the sender had recorded");
		await expect(panel(page)).toContainText("1 part of this roadmap");
		await expect(panel(page)).toContainText(
			"Pictures in notes appear as links",
		);
		await expect(panel(page)).not.toContainText("left out");
		await expect(panel(page)).toContainText("npx @roadraven/mcp");
		await expect(page.locator(CARD).first()).toContainText(
			"✓ Passed at 4be1c0d (recorded)",
		);
	});

	test("says what the sender left out", async ({ page }) => {
		await open(page, doc, { notes: false, checks: false, data: false }, states);
		await expect(panel(page)).toContainText(
			"The sender left out: notes, checks, other tool data.",
		);
		await expect(panel(page)).not.toContainText("Pictures");
		await expect(panel(page)).not.toContainText("Check results");
	});

	test("says when only the first of several trees is drawn", async ({
		page,
	}) => {
		await open(page, {
			...doc,
			nodes: [doc.nodes[0], { ...doc.nodes[0], id: "c" }],
		});
		await expect(panel(page)).toContainText("has 2 separate trees");
	});

	test("closes, comes back from the bar, all by keyboard", async ({ page }) => {
		await open(page, doc);
		const button = page.getByRole("button", { name: "About this view" });
		await panel(page).getByRole("button", { name: "Close" }).focus();
		await page.keyboard.press("Enter");
		await expect(panel(page)).toHaveCount(0);
		await expect(button).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(panel(page)).toBeVisible();
		// Reached with Tab alone from the top of the page.
		await page.locator("body").press("Home");
		let reached = false;
		for (let i = 0; i < 15 && !reached; i++) {
			await page.keyboard.press("Tab");
			reached = await panel(page).evaluate((el) =>
				el.contains(document.activeElement),
			);
		}
		expect(reached).toBe(true);
	});

	test("works on a phone without covering the cards", async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await open(page, doc);
		const canvas = await page.getByRole("application").boundingBox();
		const about = await panel(page).boundingBox();
		expect(canvas?.height).toBeGreaterThan(250);
		expect((canvas?.y ?? 0) + (canvas?.height ?? 0)).toBeLessThanOrEqual(
			(about?.y ?? 0) + 1,
		);
		const wide = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		);
		expect(wide).toBeLessThanOrEqual(0);
		await page.locator(CARD).first().click();
		const card = page.getByRole("complementary", { name: "Node details" });
		await expect.poll(async () => (await card.boundingBox())?.width).toBe(375);
		await card.getByRole("button", { name: "Close panel" }).click();
		await expect(page.locator(CARD).first()).toBeVisible();
	});

	test("has no serious accessibility finding", async ({ page }) => {
		await open(page, doc);
		const { violations } = await new AxeBuilder({ page }).analyze();
		const serious = violations.filter((v) =>
			/critical|serious/.test(v.impact ?? ""),
		);
		expect(serious.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
	});
});

test.describe("what nobody should trust", () => {
	const message = (page: Page) => page.getByRole("alert");
	const refused = async (page: Page, where: string, text: RegExp) => {
		await page.goto(where);
		await expect(message(page)).toContainText(text);
		await expect(page.locator(CARD)).toHaveCount(0);
	};
	const forge = (text: string) =>
		`#v1.${deflateRawSync(text).toString("base64url")}`;

	test("links that hold no roadmap end in a message", async ({ page }) => {
		const cases: [string, RegExp][] = [
			["", /holds none/],
			["#hello", /not a roadmap link/],
			["#v1.%00", /cut off or damaged/],
			["#v1.AAAA", /cut off or damaged/],
			[forge('{"roadmap":{"nodes":7}}'), /no valid roadmap/],
			[forge(" ".repeat(9_000_000)), /2 MB/],
		];
		for (const [where, text] of cases) {
			await page.goto("about:blank");
			await refused(page, `./${where}`, text);
		}
		expect(outside.get(page)).toEqual([]);
	});

	test("addresses that are no public file end in a message", async ({
		page,
	}) => {
		for (const bad of [
			"javascript:alert(1)",
			"file:///etc/passwd",
			"http://files.example/a.json",
			"data:application/json,{}",
		])
			await refused(page, `?url=${encodeURIComponent(bad)}`, /https:\/\//);
		expect(outside.get(page)).toEqual([]);
	});

	test("a host that refuses other pages is named", async ({ page }) => {
		await page.route(ADDRESS, (r) =>
			r.fulfill({
				body: readFileSync(join(SAMPLES, "hello-world.json"), "utf8"),
				// Playwright allows every page unless the answer names one.
				headers: { "access-control-allow-origin": "https://other.example" },
			}),
		);
		await refused(page, `?url=${ADDRESS}`, /could not read.*files\.example/);
	});

	test("nothing in a roadmap runs or is fetched", async ({ page }) => {
		const notes = [
			"<script>alert(1)</script>",
			"<img src=x onerror=alert(1)>",
			"![p](https://evil.example/p.png)",
			"[run](javascript:alert(1))",
			'<a href="https://evil.example" onclick="alert(1)">x</a>',
			"<iframe src=https://evil.example></iframe>",
		].join("\n\n");
		await open(page, {
			version: "1.0",
			title: "<img src=x onerror=alert(1)>",
			statusConfig: [
				{
					id: "s",
					label: "S",
					category: "open",
					color: "url(https://evil.example/c.png)",
				},
			],
			nodes: [
				{
					id: "constructor",
					title: "<script>alert(1)</script>",
					status: "s",
					notes,
					$ref: "https://evil.example/r.json",
				},
			],
		});
		await page.locator(CARD).first().click();
		const panel = page.getByRole("complementary", { name: "Node details" });
		await expect(panel.getByRole("link", { name: "Picture: p" })).toBeVisible();
		expect(await panel.locator("img, script, iframe, [onclick]").count()).toBe(
			0,
		);
		expect(
			await panel
				.locator("a")
				.evaluateAll((links) =>
					links.map((a) => a.getAttribute("href")).filter((h) => h),
				),
		).toEqual(["https://evil.example/p.png"]);
		await page.waitForTimeout(300);
		expect(outside.get(page)).toEqual([]);
	});

	test("notes made to freeze the tab open quickly, in the worst case as text", async ({
		page,
	}) => {
		const fill = (piece: string) => piece.repeat(9_900 / piece.length);
		const notes = [
			`${">".repeat(1700)}a`,
			`${"> - ".repeat(600)}a`,
			fill("[a](b"),
			fill("*a_"),
			fill("**a *b "),
			fill("![["),
			fill("|a|b|\n|-|-|\n"),
			`${"|a".repeat(90)}|\n${"|-".repeat(90)}|\n${fill("|x\n")}`,
			"![".repeat(200_000),
		];
		const nodes = notes.map((text, i) => ({
			id: `n${i}`,
			title: `n${i}`,
			status: "blocked",
			notes: text,
		}));
		const roadmap = {
			version: "1.0",
			title: "T",
			nodes: [{ id: "r", title: "R", status: "blocked", children: nodes }],
		};
		const start = Date.now();
		await page.goto(`./${forge(JSON.stringify({ roadmap }))}`);
		await expect(page.locator(CARD).first()).toBeVisible();
		const took = [Date.now() - start];
		for (const { id } of nodes) {
			const before = Date.now();
			await page.locator(`[${NODE_CARD_ATTR}="${id}"]`).dispatchEvent("click");
			await expect(
				page.getByRole("heading", { level: 2, name: id }),
			).toBeVisible({
				timeout: 10_000,
			});
			took.push(Date.now() - before);
		}
		console.log("ms to open, then per card:", took.join(" "));
		expect(Math.max(...took)).toBeLessThan(4_000);
	});

	test("a roadmap without cards offers nothing to open", async ({ page }) => {
		const roadmap = { version: "1.0", title: "T", nodes: [] };
		await refused(page, `./${forge(JSON.stringify({ roadmap }))}`, /no cards/);
		await expect(page.getByRole("button")).toHaveCount(0);
	});

	test("another link pasted into the same tab is opened", async ({ page }) => {
		await open(page, parse(join(SAMPLES, "hello-world.json")));
		const doc = parse(join(SAMPLES, "node-checks.json"));
		const { link } = await makeShareLink(doc, {}, EVERYTHING);
		await openLink(page, link as string);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(doc.title);
	});
});
