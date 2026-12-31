import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig, normalizePath, type Plugin } from "vite";
import app from "./vite.config";

const at = (path: string): string =>
	normalizePath(fileURLToPath(new URL(path, import.meta.url)));

/**
 * ../main.tsx imports "./index.css", and Tailwind only looks for class names
 * under the Vite root, which here is src/mainview/browser. browser.css is
 * index.css plus the instruction to look one folder up, so the app's entry
 * gets that file instead: one stylesheet, with every class the app uses.
 */
function appStylesheet(): Plugin {
	const appEntry = at("./src/mainview/main.tsx");
	return {
		name: "roadraven:web-stylesheet",
		enforce: "pre",
		resolveId(source, importer) {
			if (source !== "./index.css" || !importer) return null;
			return normalizePath(importer) === appEntry
				? at("./src/mainview/browser/browser.css")
				: null;
		},
	};
}

/**
 * The renderer as a static site for a browser tab (browser mode). `bun run
 * build:web` writes it into the MCP package, whose embedded host serves it
 * at http://127.0.0.1:<port>/ when no desktop app is running.
 */
export default mergeConfig(
	app,
	defineConfig({
		plugins: [appStylesheet()],
		root: "src/mainview/browser",
		// Relative asset URLs, so the page works under any path.
		base: "./",
		resolve: {
			// mergeConfig puts these ahead of the devkit aliases of the app config,
			// and the first match wins: the renderer's one Electrobun import
			// (src/mainview/rpc.ts) gets the WebSocket stand-in.
			alias: [
				{
					find: /^electrobun\/view$/,
					replacement: at("./src/mainview/browser/electroviewWs.ts"),
				},
			],
		},
		build: {
			outDir: "../../../../../plugins/claude-code/dist/web",
			// Outside the root, so Vite asks for it to be said.
			emptyOutDir: true,
		},
	}),
);
