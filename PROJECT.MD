# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Roadmap Viewer** — an Electrobun desktop app for creating, editing, and live-monitoring visual roadmap trees. Nodes map to tasks/agents; status updates arrive via WebSocket (Claude Code integration). Plain JSON data model, keyboard-first editing, markdown side panels.

> **IMPORTANT:** This is Electrobun, NOT Electron. Do not use Electron APIs, patterns, or documentation.

> **IMPORTANT:** Use `bun` and `bunx` for all package management and script execution. Do not use `npm`, `npx`, `yarn`, or `pnpm`.

## Commands

```bash
bun install           # Install dependencies — a root postinstall projects the
                      # Electrobun 2.x toolchain (Hutch/Cottontail) into a
                      # gitignored packages/desktop/.hutch/devkit; needs
                      # network on a cold cache. Windows requires Developer
                      # Mode for this step (Hutch projects the devkit via
                      # symlinks) — see CONTRIBUTING.md.
                      # A root preinstall guard (scripts/verify-package-manager.js)
                      # rejects npm/pnpm/yarn install with an explanatory error —
                      # same version-drift problem as the vitest note below,
                      # see CONTRIBUTING.md.

bun run start         # One-shot: vite build → electrobun dev (no file watching)
bun run dev           # Dev with file watching (auto-restarts bun process on changes)
bun run dev:hmr       # Dev with HMR — runs Vite dev server + electrobun concurrently (recommended)
                      # Renderer: CEF (Chromium) by default. To use WebKitGTK/WKWebView instead,
                      # create .env.local at repo root with: ROADRAVEN_RENDERER=webkit
bun run hmr           # Vite dev server only (port 5173) — used internally by dev:hmr
bun run build:canary  # Production build (canary channel)

# Tests (vitest) — ALWAYS via `bun run`, never `bunx vitest` directly.
# `bunx vitest` from workspace root pulls a different version from bun's
# global cache than the workspace-pinned one — silent version drift.
bun run test                          # Full suite across all workspaces
bun run test:desktop                  # Desktop package only (faster)
bun run test:mcp                      # MCP Vitest, including plans and browser-host processes (Node 24)
bun run test:file path/to/file.test.ts  # Single file
bun run test:typecheck                # Desktop + MCP source and test types
bun run test:typecheck:tests          # tsc over src + all test files (vitest strips types)
bun run test:coverage                 # vitest + istanbul -> packages/desktop/coverage/coverage-final.json
bun run test:e2e:ui                   # Playwright ui project (Vite dev server, single worker)
bun run test:lint                     # Full configured Biome check (matches CI)
bun run verify                        # test + typecheck + build + lint + fallow (PR-readiness)

# Linting (biome) — bunx is fine for biome (root devDep)
bun run test:lint                                      # Check configured files
bunx @biomejs/biome check --write .                      # Auto-fix
```

## Architecture

See `docs/` for detailed architecture documentation, design system guide, and developer workflow.

## Verification

Before creating a PR, run `bun run verify` (workspace tests, source and test
types, production renderer/host/web builds, full Biome check and Fallow), then
the changed-code Fallow audit described in [AGENTS.md](AGENTS.md).

Focused checks for unreadable plan files, identity and live following, and the
desktop watcher (run from the repository root):

```bash
bun run --cwd plugins/claude-code test tests/plans/unreadable.test.ts tests/plans/shared.test.ts tests/plans/follow.test.ts
bun run test:file tests/unit/fileWatcher.test.ts
```

The focused checks supplement `test:mcp`; the full MCP suite builds fresh
browser-mode artifacts for its process tests. They go through `bun run`, like
every test here: `bun test` runs Bun's own runner, which lacks the Vitest
functions these files use.

## Orchestrated phases

Multi-commit versions are run as orchestrator + sub-agent phases. The tooling
for it is **local and gitignored** — `rr-*` skills in `.claude/skills/` and
gate scripts in `scripts/phase/` — so it is not shipped with this repo, and
neither is the plan, which lives in a RoadRaven roadmap rather than markdown.

## Versioning

The desktop app version has ONE source: `packages/desktop/package.json`.
`electrobun.config.ts`, `src/bun/appVersion.ts` (main process) and the
renderer's `__APP_VERSION__` Vite define (`src/mainview/lib/appVersion.ts`)
all read it at build/run time — never add a version literal to source.

To release a new version, on an up-to-date `master` with the changes written
under `## [Unreleased]` in `CHANGELOG.md`:

```bash
bun run release X.Y.Z --rehearse   # go through every step, publish nothing
bun run release X.Y.Z              # release it; run it again after a failure
```

It bumps the version, moves the pins in `README.md` and `docs/`, runs the
checks, opens and merges the release PR, tags, and publishes. It asks before
every step that cannot be taken back, and npm still needs a person's 2FA.
Details: [docs/releasing.md](docs/releasing.md).

`bun scripts/bump-version.ts X.Y.Z` is the bump alone: the three publishable
package.json files (desktop, core, plugins/claude-code), the plugin and
marketplace manifests, `plugins/claude-code/server.json` (MCP Registry
metadata), the `@roadraven/mcp@X.Y.Z` pins in `plugins/claude-code/README.md`
and the workspace versions in `bun.lock`. It aborts without touching anything
on a mismatch, and with the current version it is a consistency check.

## Electrobun-specific patterns

- Load bundled views with `views://mainview/index.html`
- Main process imports: `import { BrowserWindow, Updater } from "electrobun/bun"`
- Renderer imports: `import { Electroview } from "electrobun/view"`
- On Electrobun 2.x, the `electrobun` package is a thin bootstrapper that
  forwards every CLI invocation to Hutch (`hutch electrobun <cmd>` —
  `prepare`, `dev`, `build`, `run`, ...). `bunx electrobun prepare` /
  `dev` / `build` all resolve through it.
- The main process runs on **Cottontail**, 2.x's default main-process
  runtime (this app is Bun-compatible via Cottontail's compat layer, not
  pinned to a Bun-specific runtime).
- `packages/desktop/.hutch/devkit` is the projected toolchain Electrobun 2.x
  serves its APIs from (vite/vitest alias `electrobun/*` there; tsconfig maps
  paths into it). It's gitignored and auto-projected by `electrobun prepare`
  (run via the root `postinstall`, and implicitly by `dev`/`build`/`run`) —
  never commit it or hand-edit it.

## Electrobun documentation

- Quick start guide: https://blackboard.sh/electrobun/docs/guides/quick-start/
- Source + issues: https://github.com/blackboardsh/electrobun
- LLM-optimised API reference: https://blackboard.sh/electrobun/llms.txt
