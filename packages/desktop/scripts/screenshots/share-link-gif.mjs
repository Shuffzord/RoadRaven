// Records screenshots/share-link/flow.gif and two stills: Share in the top bar
// of the built `serve`, the dialog, and the copied link open in the viewer.
// The link is opened at its real address, answered from docs/view, so run
// `bun run view:build` first. Needs ffmpeg. Run with `bun run screenshots:share`.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { writeGif } from "./gif.mjs";
import { launch, openTree, ROOT, serveSample } from "./plan-readers-shared.mjs";

const OUT = join(ROOT, "screenshots/share-link");
const VIEWER = "https://shuffzord.github.io/RoadRaven/view/";
const SIZE = { width: 1180, height: 640 };
const BAR = 46;
const TYPES = {
	".html": "text/html",
	".js": "text/javascript",
	".css": "text/css",
	".svg": "image/svg+xml",
};

/** One moment: the caption, and the page as it was. */
const frame = (caption, shot, pointer) => `<!doctype html><meta charset="utf-8">
<style>
body{margin:0;width:${SIZE.width}px;height:${SIZE.height + BAR}px;background:#0c0b09;font-family:Inter,system-ui,sans-serif}
header{height:${BAR}px;line-height:${BAR}px;padding:0 16px;font-size:20px;font-weight:600;color:#f0a742}
img{display:block;width:${SIZE.width}px;height:${SIZE.height}px}
i{position:absolute;width:26px;height:26px;margin:-13px;border-radius:50%;border:3px solid #fff;background:#f0a74299}
</style><header>${caption}</header><img src="data:image/png;base64,${shot}">${
	pointer ? `<i style="left:${pointer.x}px;top:${pointer.y + BAR}px"></i>` : ""
}`;

const photo = async (page) => (await page.screenshot()).toString("base64");

async function middleOf(locator) {
	const box = await locator.boundingBox();
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The viewer at its own address, from the files that are published there. */
async function openViewer(browser, link) {
	const page = await browser.newPage({ viewport: SIZE, colorScheme: "dark" });
	await page.route(`${VIEWER}**`, (route) => {
		const path = new URL(route.request().url()).pathname;
		const name = path.replace("/RoadRaven/view/", "") || "index.html";
		const file = join(ROOT, "docs/view", name);
		if (!existsSync(file)) return route.fulfill({ status: 404 });
		return route.fulfill({
			body: readFileSync(file),
			contentType: TYPES[extname(file)],
		});
	});
	await page.goto(link);
	await page.getByRole("region", { name: "About this view" }).waitFor();
	await page.waitForTimeout(900);
	return page;
}

const browser = await launch();
const sample = await serveSample("bmad", 48_760);
try {
	const tab = await openTree(browser, sample.url, {
		viewport: SIZE,
		permissions: ["clipboard-read", "clipboard-write"],
	});
	const moments = [];
	const show = async (caption, page, ms, pointer) =>
		moments.push({ html: frame(caption, await photo(page), pointer), ms });

	const first = "1. Click Share beside the roadmap's name";
	const share = tab.getByRole("button", { name: "Share this roadmap" });
	await show(first, tab, 1400);
	await show(first, tab, 900, await middleOf(share));
	await share.click();
	const dialog = tab.getByRole("dialog", { name: "Copy share link" });
	await dialog.getByText(/would add/).waitFor();

	const second = "2. Choose what goes in, and copy the link";
	writeFileSync(join(OUT, "dialog.png"), await dialog.screenshot());
	await show(second, tab, 2600);
	const copy = dialog.getByRole("button", { name: "Copy link" });
	const at = await middleOf(copy);
	await show(second, tab, 700, at);
	await copy.click();
	await dialog.getByRole("button", { name: "Copied" }).waitFor();
	await show(second, tab, 900, at);

	const link = await tab.evaluate(() => navigator.clipboard.readText());
	const viewer = await openViewer(browser, link);
	const third =
		"3. Whoever opens the link sees it in their browser, nothing installed";
	writeFileSync(join(OUT, "viewer.png"), await viewer.screenshot());
	await show(third, viewer, 2600);
	const card = viewer.getByRole("treeitem", { name: "Card payments" });
	await show(third, viewer, 800, await middleOf(card));
	await card.click();
	await viewer.waitForTimeout(900);
	await show(third, viewer, 2800);

	const size = { width: SIZE.width, height: SIZE.height + BAR };
	await writeGif(browser, moments, size, join(OUT, "flow.gif"));
	process.stdout.write(`the link has ${link.length} characters\n`);
} finally {
	await browser.close();
	await sample.stop();
}
