import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// The viewer for shared roadmaps, as GitHub Pages serves it: the built static
// page under a subpath. Built into test-results/, never into docs/view.
const ROOT = join(__dirname, "../..");
const VITE = `--config vite.view.config.ts --outDir ${join(ROOT, "test-results/view-site")}`;

export default defineConfig({
	testDir: ".",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	workers: 2,
	reporter: "list",
	outputDir: join(ROOT, "test-results/view"),
	use: {
		...devices["Desktop Chrome"],
		baseURL: "http://localhost:4174/RoadRaven/view/",
	},
	webServer: {
		command: `bunx vite build ${VITE} --emptyOutDir && bunx vite preview ${VITE} --base /RoadRaven/view/ --port 4174 --strictPort`,
		url: "http://localhost:4174/RoadRaven/view/",
		reuseExistingServer: false,
		timeout: 60_000,
		cwd: ROOT,
	},
});
