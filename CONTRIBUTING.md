# Contributing to RoadRaven

Thank you for considering a contribution. RoadRaven is a source-available desktop app under the [Functional Source License](./LICENSE) (FSL-1.1-MIT, MIT after two years) built on Electrobun (not Electron) with Bun as the
runtime. This file covers the basics; for the deeper "how the codebase fits
together" view, see [`docs/development-guide.md`](./docs/development-guide.md).

## Local setup

Prerequisites:
- [Bun](https://bun.sh) (v1.x; pinned in CI to `latest`)
- Git
- **Windows only:** Developer Mode enabled (Settings → System → For
  developers) — see [Windows build prerequisite](#windows-build-prerequisite)
  below. This is needed only to *build* RoadRaven from source; installing and
  running the packaged app does not require it.

Clone + install:

```bash
git clone https://github.com/Shuffzord/RoadRaven.git
cd RoadRaven
bun install
```

`bun install` runs a root `postinstall` that projects the Electrobun 2.x
toolchain (Hutch/Cottontail) into a gitignored `.hutch/devkit` — this needs
network access on a cold cache (or an empty `~/.hutch` cache dir) to download
the devkit, native toolchain, and bundled CEF runtime.

A root `preinstall` (`scripts/verify-package-manager.js`) refuses to run
under anything but bun — `npm install` / `pnpm install` / `yarn install`
exit immediately with a message pointing you back to `bun install`. This
isn't a style preference: a stray `pnpm install` once resolved
`@biomejs/biome` to a different version than the one `bun.lock` pins and
broke the pre-commit lint gate. `package-lock.json`, `pnpm-lock.yaml`, and
`yarn.lock` are gitignored, so a wrong-manager lockfile can't be committed
even if one gets written before the guard fires.

### Windows build prerequisite

Building RoadRaven on Windows requires **Developer Mode** (Settings → System
→ For developers → Developer Mode: On). This is undocumented upstream by
Electrobun/Hutch, and the failure mode gives no hint why: `electrobun
prepare` (run automatically by `postinstall`, and by `dev`/`build`/`run`)
projects the devkit using symlinks, and an unelevated Windows account cannot
create them — the command just fails with a bare `AccessDenied` and no
further explanation.

This is a **build-time-only** requirement. End users installing RoadRaven
from a released `.exe`/`.zip` never need Developer Mode — it only matters if
you're running `bun install` / `bun run dev` / `bun run build:canary` from
a clone of this repo.

Run the app in dev mode:

```bash
# Recommended: Vite HMR + Electrobun in parallel
bun run dev:hmr

# Alternative: one-shot vite build, then electrobun dev (no HMR)
bun run start
```

## Tests, types, lint, build

Run the full PR-readiness gate before opening a PR:

```bash
bun run verify
# = test + typecheck + build + lint + fallow
```

Individual commands:

```bash
bun run test                              # vitest across all workspaces
bun run --cwd packages/desktop test       # desktop package only (faster)
bun run --cwd packages/desktop typecheck  # tsc --noEmit
bun run test:lint                         # biome lint
bun run test:build                        # production build (catches CSS / import issues unit tests miss)
```

Static analysis (a gate: the pre-commit hook and the `fallow` CI job run it):

```bash
bunx fallow audit --base origin/master --no-baseline   # findings your branch introduces
bunx fallow                                            # whole project
```

A commit or pull request fails on any fallow finding it introduces: unused
code, duplication, complexity above the thresholds, or a broken architecture
rule. Findings that were already there are reported and do not block; treat
them as input for refactor PRs. More in the Fallow section of
[AGENTS.md](AGENTS.md).

### Testing the in-app updater locally

The packaged app checks GitHub Releases for updates, so exercising that
flow from a dev checkout needs a stand-in server. Set
`ROADRAVEN_UPDATE_BASE_URL=http://127.0.0.1:8765` before `bun run
build:canary`: the canary build then points its updater at that URL instead
of GitHub, and skips delta-patch generation, so each local build is a full
bundle.

Build and install an older version, bump the version, build again with the
same env var set, and serve the newer build's `packages/desktop/artifacts/`
directory from that URL with any static file server. The installed canary
reads `canary-win-x64-update.json` from there on its launch check and
downloads `canary-win-x64-RoadRaven-canary.tar.zst` if it is newer.

Run the installed canary (not a dev/HMR session, which never checks for
updates) and watch it through Preferences › About or the status-bar pill.
See [`docs/development-guide.md`](./docs/development-guide.md#testing-the-in-app-updater-locally)
for the fuller walkthrough.

## Documentation

Documentation lives in the [`docs/`](./docs/) directory as Markdown. For now,
read it directly on GitHub — the files render in the repo.

A GitHub Pages site (Just-the-Docs / Jekyll, configured via `docs/_config.yml`)
is set up but not published yet. It will go live at
https://shuffzord.github.io/RoadRaven/ once the first release tag is pushed (the
release workflow has a `deploy-docs` job). Until then, browse the Markdown in
`docs/`.

- **Edit docs:** modify files under `docs/`. Keep the Just-the-Docs front
  matter (`title:`, `nav_order:`, `layout:`) intact.
- **Local preview:** a local preview needs Ruby + Bundler + a manual `Gemfile`;
  most contributors can just edit the Markdown and let CI render it.

> **Everything under `docs/` is published and world-readable.** No secrets, no
> internal-only context — treat the directory as public the moment it lands on
> `master`.

## Code style

- Formatter / linter: [Biome](https://biomejs.dev/) — run via
  `bunx @biomejs/biome check --write .` to auto-fix.
- TypeScript: strict mode (per `tsconfig.json`); avoid `any`.
- Tabs for indentation (matches existing files).
- File comments and code: no `console.log` unless explicitly debugging
  — use the LogTape categories in `packages/desktop/src/bun/logging.ts`.

Pre-commit hook (Husky) runs `bunx lint-staged` + `biome check` + `tsc` +
`vitest` on the staged files. If a hook fails, fix the issue and commit
again — do NOT bypass with `--no-verify`.

## Branches and PRs

- Main branch: `master`. All PRs target `master`.
- Branch naming: `feat/short-description`, `fix/short-description`, or
  `docs/short-description`.
- Commits: conventional-style is appreciated but not enforced (e.g.,
  `feat(editor): add inline rename`, `fix(event-api): handle WebSocket EADDRINUSE`).
- PR description: clear summary + test plan + screenshots for UI changes.
  The CI gates (lint, typecheck, test, invariants) must all be green
  before review.

## Project conventions

A few rules that catch new contributors off-guard:

- **Electrobun, not Electron.** Don't import Electron APIs or look for
  `electron-builder`-style configs. See [`CLAUDE.md`](./CLAUDE.md) and
  [`docs/architecture-overview.md`](./docs/architecture-overview.md).
- **`bun` and `bunx`, not `npm`/`npx`/`yarn`/`pnpm`.** Single explicit
  exception: the release workflow uses `npm publish` (the npm CLI is the
  only registry client with first-class provenance support). A `preinstall`
  guard enforces this for installs — see [Local setup](#local-setup).
- **`@roadraven/core` zero-desktop-deps invariant.** PRs that add anything
  beyond `zod` to `packages/core/package.json` `dependencies` will fail the
  `Verify @roadraven/core dependency allowlist` CI step. Edit the
  `scripts/check-core-deps.ts` allowlist in the same PR if the addition is
  intentional, and explain it in the PR description.
- **`--rv-*` CSS tokens only.** No hardcoded colors anywhere in component
  CSS. See [`docs/design-system.md`](./docs/design-system.md).
- **`dataKey` invariant for the tree renderer.** Only increment on
  structural mutations (add/delete/move), never on status-only updates.
  See [`docs/architecture-overview.md`](./docs/architecture-overview.md)
  for why.

## Reporting issues

File issues at https://github.com/Shuffzord/RoadRaven/issues. For bug
reports, include:

- OS + version (Windows 11 22H2, Ubuntu 22.04 LTS, etc.)
- RoadRaven version (visible in the status bar or About dialog)
- Steps to reproduce
- Expected vs. actual behavior
- Log file (location is shown in the app status bar)

## License

By contributing, you agree your contributions are licensed under the
project's [LICENSE](./LICENSE).
