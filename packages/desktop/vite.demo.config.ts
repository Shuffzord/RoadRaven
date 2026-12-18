import { defineConfig, mergeConfig } from "vite";
import app from "./vite.config";

/**
 * The browser demo as a static page. `bun run demo:build` writes it to
 * docs/demo, which GitHub Pages serves from master as
 * https://shuffzord.github.io/RoadRaven/demo/.
 */
export default mergeConfig(
	app,
	defineConfig({
		root: "src/mainview/demo",
		// Relative asset URLs, so the page works under any path.
		base: "./",
		build: { outDir: "../../../../../docs/demo" },
	}),
);
