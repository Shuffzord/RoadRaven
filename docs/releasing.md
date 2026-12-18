---
title: Releasing
nav_order: 9
layout: default
---

# Releasing

## Prerequisites

- `gh` (authenticated), `claude` CLI, `bun`
- `mcp-publisher` from the [registry releases](https://github.com/modelcontextprotocol/registry/releases)
- npm account with 2FA, member of the `@roadraven` scope

## Steps

1. Merge the feature PRs.
2. Release branch and bump:
   ```bash
   git switch -c chore/release-X.Y.Z
   bun scripts/bump-version.ts X.Y.Z               # also refreshes bun.lock
   grep -rn "<previous version>" README.md docs/   # fix prose pins by hand
   ```
   Set the `## [X.Y.Z] - date` heading in `CHANGELOG.md`.
3. `bun run verify`, then commit `chore(release): bump version to X.Y.Z`.
4. `bun scripts/release-smoke.ts` (fresh install + upgrade from the previous tag in an isolated Claude config, running the app's update-toast commands). It upgrades to the committed `HEAD`, so run it after the bump commit; it refuses to run while the working tree's version differs from `HEAD`'s.
5. Rebuild the demo page: `bun run demo:build`, then commit `docs/demo` if it changed (`chore(demo): rebuild`). GitHub Pages serves it from master, and nothing else keeps it in step with the app.
6. Open the PR, wait for green CI, merge.
7. Tag the merge commit (lightweight, like previous tags) and push:
   ```bash
   git switch master && git pull
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```
8. Watch the Release workflow: `gh run watch`. It builds the Windows installer, stages `@roadraven/mcp` (`npm stage publish`) and creates the GitHub release. A tag does not build Linux: the release carries the previous release's Linux files unchanged, so Linux installs and updates stay on the last Linux version. The job fails before creating the release if the latest release has no Linux files.
9. Approve the npm stage. Find the id in the run's "Publish @roadraven/mcp" log:
   ```bash
   npm stage approve <stage-id>     # 2FA; or approve on npmjs.com
   ```
10. Publish to the MCP Registry:
   ```bash
   cd plugins/claude-code
   mcp-publisher login github && mcp-publisher publish
   ```
11. Replace the GitHub release body with the CHANGELOG notes, including an "already on the plugin" section for users who only need `/plugin marketplace update`:
    ```bash
    gh release edit vX.Y.Z --notes-file notes.md
    ```
12. Verify, then announce:
    ```bash
    bun scripts/release-verify.ts
    ```
13. Linux, once this version has been tested on Linux. If it was tested before the tag, run this right after step 8, when the release exists, so Linux is not left on the old version. Run it for the latest tag only. It builds Linux from the tag, uploads the new Linux files and `SHA256SUMS` to that tag's release, then deletes the carried Linux files the new build did not replace:
    ```bash
    gh workflow run release-linux.yml -f ref=vX.Y.Z
    gh run watch
    ```

## Pitfalls

- Claude Code does not auto-update third-party marketplaces. Users need `/plugin marketplace update roadraven`, or auto-update enabled for it.
- Plugin `update` does not install newly added dependencies; call it out in the notes when a release adds one.
- `raw.githubusercontent.com` caches up to 5 minutes; a marketplace FAIL right after merge may just need a retry.
- The npm publish is stage-only by design: until step 9, `release-verify` reports npm FAIL.
- Until step 13, the latest release's Linux files are the carried ones from an older version. `release-verify` passes because the files are there; it does not check which version they are.
- The plugin is served from `master` to every platform, so it reaches Linux users before the Linux app does. The app's Setup Wizard installs the plugin for Claude Code too, so new Linux setups get it as well. If the new plugin needs a newer app (`MIN_APP_VERSION`, below), Linux users of the plugin and new Linux setups are blocked until step 13. The release notes must say so and give `claude mcp add -s user roadraven -- npx -y @roadraven/mcp@<last Linux version>` as the way in until then.
- The plugin refuses an app older than `MIN_APP_VERSION` in `plugins/claude-code/launcher.mjs`. `bump-version.ts` does not touch it: raise it by hand, only in a release whose plugin needs a tool or option that older apps' servers lack.
