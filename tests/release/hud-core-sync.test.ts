// The roadraven-hud mod keeps generated copies of packages/hud-core/src: an installed Claude Code
// plugin is only its own folder, so it cannot import the workspace package.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const src = "packages/hud-core/src";
const copy = "plugins/roadraven-hud/hooks/core";
const tsIn = (dir: string) =>
	readdirSync(dir)
		.filter((f) => f.endsWith(".ts"))
		.sort();
const header = (f: string) =>
	`// GENERATED from ${src}/${f} by scripts/sync-hud-core.ts — do not edit.\n`;

it("HUD core copies match packages/hud-core/src", () => {
	const hint = "run `bun scripts/sync-hud-core.ts` to resync";
	expect(tsIn(src).length, "hud-core has no sources").toBeGreaterThan(0);
	expect(readdirSync(copy).sort(), `core file names differ: ${hint}`).toEqual(
		tsIn(src),
	);
	for (const f of tsIn(src)) {
		const want = header(f) + readFileSync(join(src, f), "utf8");
		const same = readFileSync(join(copy, f), "utf8") === want;
		expect(same, `${copy}/${f} differs from ${src}/${f}: ${hint}`).toBe(true);
	}
});
