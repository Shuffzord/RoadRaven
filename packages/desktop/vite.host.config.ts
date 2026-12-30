import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath, type Plugin } from "vite";
import pkg from "./package.json" with { type: "json" };

/**
 * The browser-mode host (src/host) as one file for plain Node:
 * plugins/claude-code/dist/host.js, which the MCP server import()s when no
 * desktop app is running. `bun run --cwd packages/desktop build:host`.
 *
 * It is a Vite build rather than `bun build` because the host bundles the
 * renderer's own modules (stores, agent dispatcher, file flows), and those
 * use what Vite provides: `__APP_VERSION__`, `import.meta.env`,
 * `import.meta.glob`.
 */

const here = dirname(fileURLToPath(import.meta.url));
// Compared with the ids Vite resolves, which use forward slashes on every
// system; a plain join() gives backslashes on Windows and never matches.
const bunPlatformDir = normalizePath(join(here, "src", "bun", "platform"));
const hostPlatformDir = join(here, "src", "host", "platform");
const samplesDir = normalizePath(join(here, "..", "..", "samples"));
const NO_SAMPLE = "\0roadraven-host-no-sample";

const BUN_ONLY = new Set(["electrobun/bun", "bun"]);

/**
 * Keeps Electrobun and Bun out of the bundle. The shared main-process modules
 * reach both only through src/bun/platform/*; each of those the host uses has
 * a Node twin of the same name in src/host/platform, swapped in here. A
 * platform module without a twin, or a direct import of `electrobun/bun` or
 * `bun`, fails the build: it would build clean and throw in Node otherwise.
 */
function nodePlatformTwins(): Plugin {
	return {
		name: "roadraven-host-node-platform",
		enforce: "pre",
		async resolveId(source, importer, options) {
			if (BUN_ONLY.has(source)) {
				this.error(
					`"${source}" imported by ${importer}: the host runs on plain Node. Go through src/bun/platform/* and give it a twin in src/host/platform.`,
				);
			}
			const id = await resolvedIn(
				this,
				bunPlatformDir,
				source,
				importer,
				options,
			);
			if (id === null) return null;
			const twin = join(hostPlatformDir, basename(id));
			if (!existsSync(twin)) {
				this.error(
					`${id} (imported by ${importer}) has no Node twin at ${twin}.`,
				);
			}
			return normalizePath(twin);
		},
	};
}

/**
 * The bundled sample roadmaps (src/mainview/samples.ts) are opened by a tab
 * from its own bundle, never by the host: leave ~140 kB out.
 */
function noSamples(): Plugin {
	return {
		name: "roadraven-host-no-samples",
		enforce: "pre",
		async resolveId(source, importer, options) {
			const id = await resolvedIn(this, samplesDir, source, importer, options);
			return id === null ? null : NO_SAMPLE;
		},
		load(id) {
			return id === NO_SAMPLE ? "export default null;" : null;
		},
	};
}

type ResolveContext = ThisParameterType<
	Extract<NonNullable<Plugin["resolveId"]>, (...args: never[]) => unknown>
>;

/** What `source` resolves to when that file sits directly in `dir`, else null. */
async function resolvedIn(
	context: ResolveContext,
	dir: string,
	source: string,
	importer: string | undefined,
	options: Parameters<ResolveContext["resolve"]>[2],
): Promise<string | null> {
	const resolved = await context.resolve(source, importer, {
		...options,
		skipSelf: true,
	});
	return resolved && dirname(normalizePath(resolved.id)) === dir
		? resolved.id
		: null;
}

export default defineConfig({
	plugins: [noSamples(), nodePlatformTwins()],
	resolve: {
		// src/mainview/rpc.ts imports the renderer side of Electrobun's RPC; in
		// the host both sides are in one process (src/host/bridge.ts).
		alias: {
			"electrobun/view": join(here, "src", "host", "electroview.ts"),
		},
	},
	define: {
		// Same define as vite.config.ts (src/mainview/lib/appVersion.ts).
		__APP_VERSION__: JSON.stringify(pkg.version),
		// React is bundled (zustand's `create` imports it) but never renders;
		// this picks its production build instead of shipping both.
		"process.env.NODE_ENV": JSON.stringify("production"),
		// `ws` probes two optional native add-ons with require(). They are not
		// installed, and Vite bundles an empty object in their place, which ws
		// would then call into; these are ws's own switches for "do not probe".
		"process.env.WS_NO_BUFFER_UTIL": JSON.stringify("1"),
		"process.env.WS_NO_UTF_8_VALIDATE": JSON.stringify("1"),
	},
	// Bundle every dependency: host.js ships alone in the npm package.
	ssr: { noExternal: true },
	build: {
		ssr: "src/host/index.ts",
		target: "node22",
		outDir: "../../plugins/claude-code/dist",
		// dist/ also holds the MCP server (index.js) and the web app (web/).
		emptyOutDir: false,
		// Readable stack traces from users; the file is not served to browsers.
		minify: false,
		rollupOptions: {
			output: {
				format: "es",
				entryFileNames: "host.js",
				// One file: the renderer modules' lazy import()s are folded in.
				inlineDynamicImports: true,
			},
		},
	},
});
