import { cpSync } from "node:fs";
import { defineConfig } from "tsup";

// One self-contained ESM file for Pi: @roadraven/hud-core (a private workspace package) is bundled
// in, while the Pi host packages stay external because Pi supplies its own copies at run time.
// The demo's themes and fixture are copied beside the bundle, where src/demo.ts looks first.
export default defineConfig({
	entry: ["src/index.ts"],
	format: ["esm"],
	clean: true,
	target: "node20",
	outDir: "dist",
	splitting: false,
	treeshake: true,
	noExternal: [/^@roadraven\/hud-core/],
	external: [/^@earendil-works\//, "typebox"],
	onSuccess: async () => {
		cpSync("../roadraven-hud/themes", "dist/themes", { recursive: true });
		cpSync(
			"fixtures/hud-demo.roadmap.json",
			"dist/fixtures/hud-demo.roadmap.json",
		);
	},
});
