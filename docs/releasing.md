---
title: Releasing
nav_order: 9
layout: default
---

# Releasing

```bash
bun run release X.Y.Z --rehearse   # go through every step, publish nothing
bun run release X.Y.Z              # release it
```

Before that:

1. Merge the feature PRs.
2. Write what changed in `CHANGELOG.md`, under `## [Unreleased]`, on master. The version bump is part of the command; if master already has it, that is fine too.
3. Be on an up-to-date, clean `master`.

The script is `scripts/release.ts`. It has been rehearsed on Linux and Windows.

## What you need

- `gh`, logged in (`gh auth login`)
- `claude`, the Claude Code CLI
- An npm that knows `npm stage` (`npm install -g npm@latest`), logged in with an account in the `@roadraven` scope, with 2FA
- `mcp-publisher` from the [registry releases](https://github.com/modelcontextprotocol/registry/releases)

The first step checks all of this. It lists every problem at once, each with its fix.

## The steps

| Step | What it does |
|---|---|
| preflight | Checks the tools, the version, the changelog, `master`, the tag, and that the latest GitHub release is complete (the delta patches build on it) |
| release branch | `chore/release-X.Y.Z` |
| version, pins, changelog | Runs `scripts/bump-version.ts`, moves the version pins in `README.md` and `docs/`, dates the changelog heading |
| checks | `bun run verify`, the Claude Code pane tests, `tests/release`, `bun run demo:build`, `bun run view:build` |
| commit | `chore(release): bump version to X.Y.Z`, and `chore(demo): rebuild` if the demo or the viewer page changed |
| plugin install and upgrade | `bun run release:smoke`: a fresh install and an upgrade from the previous tag, in an isolated Claude config |
| push, pull request | Opens the release PR |
| CI | Waits for `ci.yml` on the PR |
| merge | **Asks you**, then merges the PR |
| tag | **Asks you**, then tags the merge commit and pushes the tag |
| Release workflow | Waits for `release.yml`: it builds the installers, creates the GitHub release and stages the npm package |
| npm | **Asks you**, then runs `npm stage approve <id>`. The id comes from the workflow's log |
| MCP Registry | **Asks you**, then runs `mcp-publisher login github` and `mcp-publisher publish` |
| release notes | Replaces the GitHub release body with the changelog section, the install commands and the "Already on the plugin?" commands |
| verify | `bun run release:verify`, repeated for up to 10 minutes while caches expire |

The pane tests (`claude plugin test plugins/roadraven-hud`) are a separate check because neither `bun run verify` nor CI runs them: the mod is not a workspace. They hold the regression tests for 0.9.3, where the pane asked for the roadmap about 7 times a second after a compaction and hung the session.

## What you still do

- Answer **y** four times: merge, tag, npm, MCP Registry. None of these can be taken back. No flag skips the questions. Without a terminal the script stops there and prints the command.
- Type your npm 2FA code. CI can only *stage* the npm package, so a stolen CI run cannot publish one. Your 2FA is what makes it public. Do not automate it and do not give CI the right to publish.
- Log in to the MCP Registry with GitHub, when `mcp-publisher` shows a code.
- Read the lines marked `left as history, check it`. They name the old version and were not changed, because they read like history ("since v1.2.3"). Fix a wrong one on the release branch before you merge.
- Read the release notes on GitHub. Edit them there if you want an introduction.

## When a step fails

Fix what it says, then run the same command again. Each step first looks at git, GitHub, npm and the MCP Registry to see if it is already done, so nothing is done twice. There is no state file.

- **Checks or the commit fail:** you are on the release branch with the bump in place. Fix it there and run the command again. If the fix belongs in its own commit, commit it first, without the version files.
- **CI fails:** re-run the job, or commit a fix on the release branch. The command pushes it and waits again.
- **The Release workflow fails:** re-run its failed jobs on GitHub. Do not create the GitHub release by hand.
- **No npm stage id in the log:** `npm stage list @roadraven/mcp`, then `npm stage approve <id>`.

## The rehearsal

`--rehearse` does all of this in a temporary clone of your committed `HEAD`, whatever branch you are on. The clone's `origin` is a local bare repo, so the branch, the merge and the tag are pushed for real, but only there. It prints `REHEARSAL: would run: <command>` for every public step.

It cannot publish:

- The clone does not know the GitHub repo as a remote.
- The commands get no tokens and none of your `gh` or npm logins.
- The script refuses to start a command that could publish (`forbiddenInRehearsal`).

It checks the npm package with `npm pack --dry-run`, and `server.json` with `mcp-publisher validate` (offline, with fewer rules, if that is not installed). At the end it checks that your repo is as before, and prints a table. It exits with an error if a step failed. `SKIP` means a step was *not* tested; the table says why:

- **CI**: it exists only on GitHub.
- **Release workflow**: the installers are built on GitHub's machines, so your computer cannot rehearse it. The **Release rehearsal** workflow can, see below.
- **verify**: the version is not public. It runs the check on the current public version and shows the result.

### On GitHub's machines

Start **Release rehearsal** under Actions on GitHub (`release-rehearsal.yml`), or:

```bash
gh workflow run release-rehearsal.yml -f version=99.0.0
```

It builds every installer with the same steps as a release (both call `release-build.yml`). Then it installs them on clean Windows, Linux and macOS machines with the README's one-line commands, changes a node's status in the app that starts, and runs `bun run release 99.0.0 --rehearse --artifacts <the built files>`, which checks the full file list (`scripts/release-assets.ts`), `SHA256SUMS` and the versions. Its token can only read, so it cannot publish. It takes about half an hour.

## macOS

The app is not signed by an Apple-registered developer. The build signs it "ad hoc", which needs no Apple account and is enough for Apple Silicon to start it. `install.sh` works without a warning, because only a browser marks a download for macOS to block. To sign for real one day, see `SIGNING` in `packages/desktop/electrobun.config.ts`.

Nobody on the project has a Mac: `macos.yml` installs and uses the app on GitHub's Macs. **Look at its screenshots before a release.** They showed what no automatic check saw: every card drawn in the wrong place. For a person with a Mac there is the [Mac test kit](mac-test-kit.md).

## Pitfalls

- Claude Code does not auto-update third-party marketplaces. Users need `/plugin marketplace update roadraven`, or auto-update enabled for it.
- Plugin `update` does not install newly added dependencies. Say so in the changelog when a release adds one.
- `raw.githubusercontent.com` caches up to 5 minutes. A marketplace FAIL right after the merge may just need a retry.
- Until you approve the npm stage, `release:verify` reports npm FAIL.
- The plugin refuses an app older than `MIN_APP_VERSION` in `plugins/claude-code/launcher.mjs`. The release does not touch it. Raise it by hand, only in a release whose plugin needs a tool or option that older apps' servers lack.
- GitHub Pages serves `docs/demo` and `docs/view` (the page that opens share links) from master. Only a release rebuilds them. A change to what a share link holds (`src/mainview/share`) must keep older links working: `linkFormat.test.ts` holds some. `bun run screenshots:preview` makes the picture that chats show beside a share link.
