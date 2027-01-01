import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import pngToIco from "png-to-ico";
import amber from "../src/mainview/themes/amber.json" with { type: "json" };

const SRC_PNG = resolve(
	import.meta.dir,
	"../src/mainview/assets/raven-logo.png",
);
const OUT_DIR = resolve(import.meta.dir, "../assets");
const OUT_PNG = resolve(OUT_DIR, "icon.png");
const OUT_ICO = resolve(OUT_DIR, "icon.ico");

if (!existsSync(SRC_PNG)) {
	throw new Error(`source not found: ${SRC_PNG}`);
}

await mkdir(OUT_DIR, { recursive: true });
await copyFile(SRC_PNG, OUT_PNG);

const ico = await pngToIco(SRC_PNG);
await writeFile(OUT_ICO, ico);

// macOS: the logo on the amber theme's background, because the bare white logo
// disappears on a light Dock. Electrobun turns icon.iconset into AppIcon.icns.
// 824 of 1024 px with 185 px corners is Apple's icon grid.
const svg = await readFile(
	resolve(import.meta.dir, "../src/mainview/assets/raven-logo.svg"),
	"utf-8",
);
const iconset = resolve(OUT_DIR, "icon.iconset");
await mkdir(iconset, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(
	`<style>
		body { margin: 0 }
		div { position: absolute; inset: 9.765vw; border-radius: 18.1vw; background: ${amber.colors["bg-base"]} }
		svg { position: absolute; inset: 12%; width: 76%; height: 76%; fill: ${amber.colors.accent} }
	</style><div>${svg}</div>`,
);
for (const size of [16, 32, 128, 256, 512]) {
	for (const [scale, suffix] of [
		[1, ""],
		[2, "@2x"],
	] as const) {
		await page.setViewportSize({ width: size * scale, height: size * scale });
		await page.screenshot({
			path: resolve(iconset, `icon_${size}x${size}${suffix}.png`),
			omitBackground: true,
		});
	}
}
await browser.close();
