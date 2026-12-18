import { resolve } from "node:path";
import { defineConfig } from "@playwright/test";

/** Records the demo page's scripted run: `bun run demo:record` from the repo root. */
export default defineConfig({
	testDir: __dirname,
	testMatch: "record.spec.ts",
	workers: 1,
	retries: 0,
	// The run is about a minute; the GIF encode follows it.
	timeout: 180_000,
	reporter: "list",
	outputDir: resolve(__dirname, "../../test-results/demo"),
	use: {
		browserName: "chromium",
		baseURL: "http://127.0.0.1:5176",
		viewport: { width: 1280, height: 720 },
		video: { mode: "on", size: { width: 1280, height: 720 } },
		colorScheme: "dark",
		locale: "en-US",
	},
	webServer: {
		command: "bunx vite --host 127.0.0.1 --port 5176 --strictPort",
		cwd: resolve(__dirname, "../.."),
		url: "http://127.0.0.1:5176",
		reuseExistingServer: false,
		timeout: 30_000,
	},
});
