import type { ElectrobunConfig } from "electrobun";
import pkg from "./package.json" with { type: "json" };

// Linux/macOS default: bundled CEF (Chromium) — WebKitGTK renders the app incorrectly.
// Windows default: the system WebView2 (itself Chromium), so no CEF bundle and a
// much smaller installer.
// Override in .env.local: ROADRAVEN_RENDERER=cef bundles CEF, =webkit uses the
// system webview (WebKitGTK / WKWebView / WebView2).
const renderer = process.env.ROADRAVEN_RENDERER;
const bundleCEF = renderer !== "webkit";
const bundleCEFWin = renderer === "cef";

// The bundled Chromium allows one process per profile. When the app is started
// while it is already running, the second process passes its command line to the
// first, which then opens a plain Chromium browser window. This flag, passed on
// with it, says not to.
const chromiumFlags = { "no-startup-window": true };

// Local update UAT builds: ROADRAVEN_UPDATE_BASE_URL points the packaged app's
// updater at a local static server (e.g. http://127.0.0.1:8765) and skips the
// delta-patch fetch against the real previous release. Unset for real releases.
const updateBaseUrl = process.env.ROADRAVEN_UPDATE_BASE_URL;

export default {
	app: {
		name: "RoadRaven",
		identifier: "io.github.shuffzord.roadraven",
		// Single source of the desktop app version (also read by src/bun/appVersion.ts
		// and the `__APP_VERSION__` Vite define). Bump it in package.json.
		version: pkg.version,
	},
	build: {
		// Cottontail is Electrobun 2.x's default main-process runtime and ships a
		// Bun compatibility layer (runtime_modules/bun: file-io, http-server-runtime).
		// It covers what this main process needs — Bun.serve in eventServer.ts,
		// Bun.file, Bun.write, import.meta.dir — so we stay on the framework
		// default rather than pinning "bun" and carrying the divergence.
		// Verified by launching the app and exercising the Event API, including
		// the EADDRINUSE port-fallback path that depends on Bun.serve throwing
		// synchronously (I-04 in eventServer.ts).
		mainProcess: "cottontail",
		copy: {
			"dist/index.html": "views/mainview/index.html",
			"dist/assets": "views/mainview/assets",
			// MCP server bundle (v0.6) — built by `bun run build:mcp` into
			// assets/mcp/index.js, shipped so the Setup Wizard can install the
			// Claude Code integration. Resolved at runtime by mcpInstaller.ts.
			"assets/mcp/index.js": "mcp/index.js",
			// The skills the Setup Wizard installs for OpenCode, next to mcp/ as
			// in plugins/claude-code. Installed by openCodeSkills.ts.
			"../../plugins/claude-code/skills": "skills",
		},
		watchIgnore: ["dist/**"],
		mac: {
			bundleCEF,
			// macOS keeps using WKWebView unless told otherwise, even with CEF in
			// the bundle, and WKWebView draws every card in the canvas corner.
			defaultRenderer: bundleCEF ? "cef" : "native",
			chromiumFlags,
			icons: "assets/icon.iconset",
			// The .dmg holds the app itself, not a wrapper that unpacks on first
			// start and replaces itself: that breaks the signature and fails when
			// macOS runs a browser download from a read-only copy.
			bundleMode: "expanded",
			// SIGNING. The macOS jobs set ELECTROBUN_DEVELOPER_ID to "-", which is
			// ad-hoc signing: no Apple account, and Apple Silicon can start the app.
			// To sign for real, set it to the "Developer ID Application" identity
			// and add the ELECTROBUN_APPLEAPIKEY, _APPLEAPIISSUER and
			// _APPLEAPIKEYPATH secrets, which also turns on notarization.
			codesign: !!process.env.ELECTROBUN_DEVELOPER_ID,
			notarize: !!process.env.ELECTROBUN_APPLEAPIKEY,
		},
		linux: { bundleCEF, icon: "assets/icon.png", chromiumFlags },
		win: { bundleCEF: bundleCEFWin, icon: "assets/icon.ico" },
	},
	release: updateBaseUrl
		? { baseUrl: updateBaseUrl, generatePatch: false }
		: {
				// Strategy A from RESEARCH.md Pattern 5 — GitHub Releases /latest/download
				// always resolves to the most recent non-prerelease Release (D-10: stable only).
				// v1.1 canary work will switch to a gh-pages-hosted manifest folder.
				baseUrl:
					"https://github.com/Shuffzord/RoadRaven/releases/latest/download",
			},
} satisfies ElectrobunConfig;
