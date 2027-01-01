import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { DEMO_LINK } from "../../src/mainview/demo/demoLink";
import {
	NODE_CARD_ATTR,
	NODE_STATUS_ATTR,
} from "../../src/mainview/lib/domContract";
import {
	LOGO_FX_EVENT,
	LOGO_FX_VARIANT,
} from "../../src/mainview/lib/logoFx/constants";
import { type ShareChoice, VIEW_URL } from "../../src/mainview/share/shareLink";
import { forge, makeLink } from "../helpers/shareLink";

const SAMPLES = join(__dirname, "../../../../samples");
const EVERYTHING: ShareChoice = {
	notes: true,
	checks: true,
	links: true,
	data: true,
};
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
	const { link, length } = await makeLink(doc, states, choice);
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
	await page.getByRole("button", { name: "Download this roadmap" }).click();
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

/** The page has chosen how deep the tree opens: in its first frames. */
const settled = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<void>((done) => {
				requestAnimationFrame(() => requestAnimationFrame(() => done()));
			}),
	);

/** Every card on the canvas says what its node says, notes included. */
async function expectSameOnCanvas(page: Page, doc: RoadmapSchema) {
	await expect(page.locator(CARD).first()).toBeVisible();
	// A large roadmap opens folded: open every card there is.
	const openAll = page.getByRole("button", { name: "Open all cards" });
	await settled(page);
	if (await openAll.isVisible()) await openAll.click();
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
		const inLink = (await makeLink(doc, {}, EVERYTHING)).link !== null;
		// With everything in it, gsd-roadmap is over the limit: by address.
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

test("a roadmap too big for a link is shown from its address", async ({
	page,
}) => {
	const doc = parse(join(SAMPLES, "cfa-l1/topic-04-fsa.json"));
	expect((await makeLink(doc, {}, EVERYTHING)).link).toBeNull();
	await openAddress(page, doc);
	await expectSameOnCanvas(page, doc);
	// The file as it is there, its edit counter too.
	const { revision } = doc;
	const whole = { ...(expected(doc) as RoadmapSchema), revision };
	expect(await downloaded(page)).toEqual(whole);
	expect(outside.get(page)).toEqual([ADDRESS]);
});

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
				git: { repo: "a/b", pr: 7 },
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
		const bar = page.getByRole("banner");
		await expect(bar).toContainText("a live task tree for AI coding agents");
		await expect(
			bar.getByRole("link", { name: "See a live demo" }),
		).toHaveAttribute("href", "https://shuffzord.github.io/RoadRaven/demo/");
		await page.getByRole("button", { name: "Copy the command" }).click();
		await expect(panel(page)).toContainText(/Copied|Select and copy it/);
		await expect(page.locator(CARD).first()).toContainText(
			"✓ Passed at commit 4be1c0d, as recorded by the sender",
		);
		await page.locator(CARD).first().click();
		const card = page.getByRole("complementary", { name: "Node details" });
		await expect(card).toContainText("Card details");
		await expect(card).toContainText(
			"Passed at commit 4be1c0d, as recorded by the sender",
		);
		await expect(card.getByText(/^ID$/)).toHaveCount(0);
	});

	test("says what the sender left out", async ({ page }) => {
		await open(
			page,
			doc,
			{ notes: false, checks: false, links: false, data: false },
			states,
		);
		await expect(panel(page)).toContainText(
			"The sender left out: notes, checks, other tool data, branch and pull request links.",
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
		await expect(
			page.getByRole("link", { name: "Made with RoadRaven" }),
		).toBeVisible();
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
		// All 15 cards would be too small to read on a phone.
		await open(page, parse(join(SAMPLES, "getting-started.json")));
		await expect(page.locator(CARD)).toHaveCount(4);
		const canvas = await page.getByRole("application").boundingBox();
		const about = await panel(page).boundingBox();
		expect(canvas?.height).toBeGreaterThan(450);
		// The next step is there without scrolling; the rest is one tap away.
		await expect(
			panel(page).getByRole("link", { name: "See a live demo" }),
		).toBeInViewport({ ratio: 1 });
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
		await panel(page).getByRole("button", { name: /^More/ }).click();
		await expect(panel(page)).toContainText("It does not update");
		await expect(
			panel(page).getByRole("button", { name: "Download this roadmap" }),
		).toBeVisible();
	});

	test("one click opens one more level of a deep tree", async ({ page }) => {
		const level = (depth: number, id: string): RoadmapNode => ({
			id,
			title: id,
			status: "blocked",
			children:
				depth < 4
					? [1, 2, 3, 4].map((n) => level(depth + 1, `${id}.${n}`))
					: undefined,
		});
		// 341 cards on five levels.
		const deep = { ...doc, nodes: [level(0, "r")] };
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page, deep);
		await settled(page);
		const shown = await page.locator(CARD).count();
		expect(shown).toBe(5);
		for (const [id, now] of [
			["r.1", 9],
			["r.1.2", 13],
			["r.1.2.1", 17],
		] as const) {
			await page
				.locator(`[${NODE_CARD_ATTR}="${id}"]`)
				.getByRole("button")
				.click();
			await expect(page.locator(CARD)).toHaveCount(now);
			await page.getByRole("button", { name: "Fit" }).click();
		}
		await page.getByRole("button", { name: "Open all cards" }).click();
		await expect(page.locator(CARD)).toHaveCount(341);
	});

	test("the fold button covers no line of a card", async ({ page }) => {
		const states: Record<string, CheckState> = {};
		const check = { run: ["ls"] };
		const nodes = (["passed", "stale", "failed", "accepted"] as const).map(
			(state): RoadmapNode => {
				states[state] = { nodeId: state, state, commit: COMMIT };
				const children = [{ id: `${state}-1`, title: "C", status: "blocked" }];
				return {
					id: state,
					title: state,
					status: "completed",
					check,
					children,
				};
			},
		);
		const root = { id: "r", title: "R", status: "blocked", children: nodes };
		await open(page, { ...doc, nodes: [root] }, EVERYTHING, states);
		await settled(page);
		const covered = await page.locator(CARD).evaluateAll((cards) =>
			cards.flatMap((card) => {
				const button = card.querySelector("button")?.getBoundingClientRect();
				const texts = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
				const hit: (string | null)[] = [];
				for (let t = texts.nextNode(); t; t = texts.nextNode()) {
					if (!button || t.parentElement?.closest("button")) continue;
					const range = document.createRange();
					range.selectNodeContents(t);
					for (const r of range.getClientRects())
						if (
							r.right > button.left &&
							r.left < button.right &&
							r.bottom > button.top &&
							r.top < button.bottom
						)
							hit.push(t.textContent);
				}
				return hit;
			}),
		);
		expect(covered).toEqual([]);
		// And no card runs into the one below it.
		const gaps = await page.locator(CARD).evaluateAll((cards) => {
			const boxes = cards.map((card) => card.getBoundingClientRect());
			return boxes.some((a) =>
				boxes.some(
					(b) =>
						a !== b &&
						a.left < b.right &&
						b.left < a.right &&
						a.top < b.bottom &&
						b.top < a.bottom,
				),
			);
		});
		expect(gaps).toBe(false);
	});

	test.describe("on a sharp screen", () => {
		test.use({ deviceScaleFactor: 3 });
		test("the raven's idle effect runs", async ({ page }) => {
			const errors: string[] = [];
			page.on("pageerror", (e) => errors.push(e.message));
			await open(page, doc);
			await page.evaluate(
				([name, variant]) =>
					window.dispatchEvent(new CustomEvent(name, { detail: { variant } })),
				[LOGO_FX_EVENT, LOGO_FX_VARIANT.BIT_DRIFT],
			);
			await settled(page);
			expect(errors).toEqual([]);
		});
	});

	test("code in notes has a fixed-width font", async ({ page }) => {
		const notes = "Some `inline` code\n\n```\nblock\n```";
		await open(page, { ...doc, nodes: [{ ...doc.nodes[0], notes }] });
		await page.locator(CARD).first().click();
		const code = page.locator(".markdown-notes code");
		await expect(code).toHaveCount(2);
		const widths = await code.evaluateAll((all) =>
			all.map((el) => {
				const pen = document.createElement("canvas").getContext("2d");
				if (!pen) return null;
				pen.font = `20px ${getComputedStyle(el).fontFamily}`;
				return pen.measureText("iii").width === pen.measureText("WWW").width;
			}),
		);
		expect(widths).toEqual([true, true]);
	});

	test("opens as many levels as can be read, and says so", async ({ page }) => {
		const readable = async () => {
			await settled(page);
			const heights = await page
				.locator(CARD)
				.evaluateAll((all) => all.map((c) => c.getBoundingClientRect().width));
			// 220 px wide at full size.
			return Math.min(...heights) / 220;
		};
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page, parse(join(SAMPLES, "parenting-roadmap.json")));
		await expect(page.locator(CARD)).toHaveCount(8);
		expect(await readable()).toBeGreaterThan(0.44);
		await expect(panel(page)).toContainText("The first 2 levels are open");
		await page.getByRole("button", { name: "Open all cards" }).click();
		await expect(page.locator(CARD)).toHaveCount(55);
		// The reader can turn the tree, and all of it stays in view.
		await page.getByRole("button", { name: "Left to right" }).click();
		await expect(
			page.getByRole("button", { name: "Top to bottom" }),
		).toBeVisible();

		await page.goto("about:blank");
		await openLink(page, `./${DEMO_LINK}`);
		await expect(panel(page)).toContainText(/The first \d levels are open/);
		await page.goto("about:blank");
		await open(page, parse(join(SAMPLES, "getting-started.json")));
		await expect(page.locator(CARD)).toHaveCount(15);
		expect(await readable()).toBeGreaterThan(0.44);
		await expect(panel(page)).not.toContainText("levels are open");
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

test.describe("a file from the visitor's own disk", () => {
	const door = (page: Page) =>
		page.getByRole("heading", { name: "Open a roadmap" });
	const drop = (page: Page, name: string, text: string) =>
		page.evaluate(
			([fileName, body]) => {
				const data = new DataTransfer();
				data.items.add(new File([body], fileName));
				const init = { dataTransfer: data, bubbles: true, cancelable: true };
				document.body.dispatchEvent(new DragEvent("dragover", init));
				document.body.dispatchEvent(new DragEvent("drop", init));
			},
			[name, text],
		);

	test("is opened from the plain address, and sent nowhere", async ({
		page,
	}) => {
		const file = join(SAMPLES, "hello-world.json");
		await page.goto("./");
		await expect(door(page)).toBeVisible();
		const waiting = page.waitForEvent("filechooser");
		await page.getByRole("button", { name: "Open a file" }).click();
		await (await waiting).setFiles(file);
		await expectSameOnCanvas(page, parse(file));
		await expect(
			page.getByRole("region", { name: "About this view" }),
		).toContainText("This is the file you opened. It stays in this tab.");
		expect(outside.get(page)).toEqual([]);
	});

	test("can be dropped, over an open roadmap too, and a bad one says so", async ({
		page,
	}) => {
		await page.goto("./");
		await expect(door(page)).toBeVisible();
		const text = (name: string) => readFileSync(join(SAMPLES, name), "utf8");
		await drop(page, "a.json", text("getting-started.json"));
		await expect(page.locator(CARD)).toHaveCount(15);
		await page.locator(CARD).nth(2).click();
		await drop(page, "b.json", text("hello-world.json"));
		await expect(page.locator(CARD)).toHaveCount(4);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(
			parse(join(SAMPLES, "hello-world.json")).title,
		);
		await drop(page, "c.json", "{}");
		await expect(page.getByRole("alert")).toContainText(/no valid roadmap/);
		await drop(page, "d.json", " ".repeat(2_000_001));
		await expect(page.getByRole("alert")).toContainText(/2 MB/);
		await drop(page, "a.json", text("getting-started.json"));
		await expect(page.locator(CARD)).toHaveCount(15);
		expect(outside.get(page)).toEqual([]);
	});

	test("the plain address offers samples that the page can read", async ({
		page,
	}) => {
		await page.goto("./");
		const links = page.getByRole("link").filter({ hasNotText: /is|demo/ });
		const hrefs = await links.evaluateAll((all) =>
			all.map((a) => a.getAttribute("href") ?? ""),
		);
		const samplesOffered = hrefs.filter((href) => href.startsWith("?url="));
		expect(samplesOffered).toHaveLength(3);
		for (const href of samplesOffered)
			parse(join(SAMPLES, href.split("/samples/")[1]));
	});
});

test("one branch says that it is a part of a larger roadmap", async ({
	page,
}) => {
	const doc = parse(join(SAMPLES, "gsd-roadmap.json"));
	const branch = doc.nodes[0].children?.[0] as RoadmapNode;
	const { link } = await makeLink(doc, {}, EVERYTHING, branch.id);
	await openLink(page, link as string);
	await expectSameOnCanvas(page, { ...doc, nodes: [branch] });
	await expect(
		page.getByRole("region", { name: "About this view" }),
	).toContainText("This is one part of a larger roadmap.");
});

test.describe("what nobody should trust", () => {
	const message = (page: Page) => page.getByRole("alert");
	const refused = async (page: Page, where: string, text: RegExp) => {
		await page.goto(where);
		await expect(message(page)).toContainText(text);
		await expect(page.locator(CARD)).toHaveCount(0);
	};
	const ONE = { t: "T", s: ["blocked"], n: ["A"] };

	test("links that hold no roadmap end in a message", async ({ page }) => {
		const cases: [string, RegExp][] = [
			["#hello", /not a roadmap link/],
			["#v1.%00", /cut off or damaged/],
			["#v1.AAAA", /cut off or damaged/],
			[await forge({ ...ONE, k: [7] }), /no valid roadmap/],
			["#v1.____AAABAgME", /cut off or damaged/],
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
			"![".repeat(80_000),
		];
		const nodes = notes.map((_, i) => ({ id: `n${i + 2}` }));
		const layout = {
			...ONE,
			n: ["R", ...nodes.map(({ id }) => id)],
			k: [notes.length],
			o: [0, ...notes],
		};
		const start = Date.now();
		await page.goto(`./${await forge(layout)}`);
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
		await refused(page, `./${await forge({ ...ONE, n: [] })}`, /no cards/);
		await expect(page.getByRole("button")).toHaveText(["Open a file"]);
	});

	test("another link pasted into the same tab is opened", async ({ page }) => {
		await open(page, parse(join(SAMPLES, "hello-world.json")));
		const doc = parse(join(SAMPLES, "node-checks.json"));
		const { link } = await makeLink(doc, {}, EVERYTHING);
		await openLink(page, link as string);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(doc.title);
	});
});
