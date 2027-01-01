// Makes the picture that chats show beside a share link: the built viewer's
// canvas under RoadRaven's name. Every link shows this one, because the part
// after the # never leaves the reader's browser. Run with
// `bun run screenshots:preview`, which builds the viewer before and after.
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { launch, ROOT } from "./plan-readers-shared.mjs";

const SAMPLE = "samples/getting-started.json";

const VIEWER = "https://shuffzord.github.io/RoadRaven/view/";
const ADDRESS = "https://sample.example/roadmap.json";
const OUT = "packages/desktop/src/mainview/view/public/preview.png";
/** The size every large preview is made for. */
const SIZE = { width: 1200, height: 630 };
const BAR = 150;
const TYPES = {
	".html": "text/html",
	".js": "text/javascript",
	".css": "text/css",
	".svg": "image/svg+xml",
};

const read = (path) => readFileSync(join(ROOT, path));
const logo = read(
	"packages/desktop/src/mainview/assets/raven-logo.svg",
).toString("base64");

const card = (canvas) => `<!doctype html><meta charset="utf-8">
<style>
body{margin:0;background:#100d0a;font-family:Inter,system-ui,sans-serif;color:#f6e3c5}
header{box-sizing:border-box;height:${BAR}px;padding:0 48px;display:flex;align-items:center;gap:26px;border-bottom:2px solid #2c2620}
i{width:96px;height:96px;background:#ffa63d;-webkit-mask:url(data:image/svg+xml;base64,${logo}) center/contain no-repeat}
b{display:block;font-size:52px;line-height:1.1}
span{font-size:27px;color:#cbb391}
img{display:block;width:${SIZE.width}px}
</style><header><i></i><div><b>RoadRaven</b><span>A shared roadmap. It opens in your browser, nothing to install.</span></div></header>
<img src="data:image/png;base64,${canvas}">`;

const browser = await launch();
try {
	const page = await browser.newPage({
		viewport: { width: 1000, height: 474 },
		deviceScaleFactor: 1.2,
		colorScheme: "dark",
	});
	await page.route(ADDRESS, (route) =>
		route.fulfill({
			body: read(SAMPLE),
			headers: { "access-control-allow-origin": "*" },
		}),
	);
	await page.route(`${VIEWER}**`, (route) => {
		const name =
			new URL(route.request().url()).pathname.replace("/RoadRaven/view/", "") ||
			"index.html";
		const file = join(ROOT, "docs/view", name);
		return existsSync(file)
			? route.fulfill({
					body: readFileSync(file),
					contentType: TYPES[extname(file)],
				})
			: route.fulfill({ status: 404 });
	});
	await page.goto(`${VIEWER}?url=${ADDRESS}`);
	await page.getByRole("button", { name: "Close this panel" }).click();
	// Two levels: more cards would be too small to read in a chat.
	const open = page.getByRole("button", { name: "Collapse subtree" });
	while ((await open.count()) > 1) await open.last().click();
	await page.waitForTimeout(400);
	await page.getByRole("button", { name: "Fit" }).first().click();
	await page.waitForTimeout(1200);
	await page.addStyleTag({
		content: "#app button:not([aria-label$=subtree]){visibility:hidden}",
	});
	const canvas = await page.getByRole("application").screenshot();
	const out = await browser.newPage({ viewport: SIZE });
	await out.setContent(card(canvas.toString("base64")));
	await out.evaluate(() => document.fonts.ready);
	await out.screenshot({ path: join(ROOT, OUT) });
} finally {
	await browser.close();
}
