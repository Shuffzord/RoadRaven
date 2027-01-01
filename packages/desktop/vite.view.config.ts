import { defineConfig, mergeConfig, type Plugin } from "vite";
import app from "./vite.config";

/**
 * The page shows strangers' roadmaps. Whatever a roadmap names, the browser
 * runs only the page's own scripts and loads only its own pictures. `https:`
 * is for the one file that `?url=` names (src/mainview/view/roadmapAddress.ts).
 */
const POLICY = [
	"default-src 'none'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data:",
	"font-src 'self'",
	"connect-src 'self' https:",
	"base-uri 'none'",
	"form-action 'none'",
].join("; ");

function contentPolicy(): Plugin {
	return {
		name: "roadraven:view-policy",
		// Not on the dev server, whose page carries a script of its own.
		apply: "build",
		transformIndexHtml: () => [
			{
				tag: "meta",
				attrs: { "http-equiv": "Content-Security-Policy", content: POLICY },
				injectTo: "head-prepend",
			},
		],
	};
}

/**
 * The viewer for shared roadmaps as a static page. `bun run view:build` writes
 * it to docs/view, which GitHub Pages serves from master as
 * https://shuffzord.github.io/RoadRaven/view/.
 */
export default mergeConfig(
	app,
	defineConfig({
		plugins: [contentPolicy()],
		root: "src/mainview/view",
		// Relative asset URLs, so the page works under any path.
		base: "./",
		build: { outDir: "../../../../../docs/view" },
	}),
);
