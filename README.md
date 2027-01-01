# RoadRaven

**A live task tree for AI coding agents.** Claude Code, or any MCP host, plans
the work as a tree on your desktop. Each node changes status by itself as the
work happens. The plan that watches itself.

[![Latest release](https://img.shields.io/github/v/release/Shuffzord/RoadRaven?label=release&color=blue)](https://github.com/Shuffzord/RoadRaven/releases/latest)
[![License: FSL-1.1-MIT](https://img.shields.io/badge/license-FSL--1.1--MIT-blue.svg)](#license)
[![Platform: macOS | Windows | Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-blue.svg)](#install)
[![MCP server on npm](https://img.shields.io/npm/v/%40roadraven%2Fmcp?label=%40roadraven%2Fmcp)](https://www.npmjs.com/package/@roadraven/mcp)

**[Watch it run in your browser](https://shuffzord.github.io/RoadRaven/demo/)**: a scripted agent run on the real canvas, nothing to install.

**Share a roadmap as a link**: click **Share** in the top bar. Whoever opens it
sees the tree in their browser, read-only, with nothing to install. The roadmap
is inside the link; nothing is uploaded. See one now:
[a sample project, 152 cards](https://shuffzord.github.io/RoadRaven/view/?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/gsd-roadmap.json) or
[a reading plan](https://shuffzord.github.io/RoadRaven/view/?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/parenting-roadmap.json).
[How it works](docs/share-links.md)

![Share in the top bar, the dialog with what goes into the link, and the same roadmap open in a browser from that link](screenshots/share-link/flow.gif)

[![A scripted run: an agent turns "Rewrite Windows in Rust" into a tree, sub-agents work it, and every card changes status live](screenshots/demo.gif)](https://shuffzord.github.io/RoadRaven/demo/)

With five sub-agents running, you can't tell which phase is stuck, which
waits for you, or what is left. The answer is spread across terminals, CI and
scrollback. RoadRaven keeps it in one place: a plain `roadmap.json` in your
repo, drawn as a tree. Whatever does the work updates it live over a local
WebSocket. No cloud, no accounts, no sprints, no story points. You own the
file.

Agent dashboards show what your agents did. RoadRaven shows what is left and
who has it, and you pass or fail the result.

https://github.com/user-attachments/assets/404a1f7d-094d-42a4-b930-6e8f31a17b6a

## What a run looks like

With the [Claude Code plugin](#skills) installed, you give Claude Code a
feature and it runs like this:

1. **Plan.** The `orchestrate` skill breaks the request into a tree of goal,
   phases and tasks.
2. **Run.** Each phase goes to a sub-agent. Its node turns active when work
   starts and moves to review when the agent hands it back.
3. **Supervise.** Checks that need a human appear as UAT items in the
   [RoadRaven pane](#claude-code-hud) inside Claude Code. You pass or fail
   them, and the orchestrator continues from your answer.

Any other MCP host gets the same tree and the 23 tools, without the skills
and the pane.

## 60-second start

**Start now.** `npx @roadraven/mcp` opens RoadRaven in your browser. Nothing
to install (macOS, Windows, Linux; needs Node.js >= 24). Register it with
your agent:

```bash
claude mcp add roadraven -- npx -y @roadraven/mcp
```

With no desktop app running, that server runs RoadRaven itself: it holds the
roadmap and serves the same canvas in a browser tab at
`http://127.0.0.1:47921`. The tab opens on the agent's first roadmap call.
To look first, run `npx -y @roadraven/mcp` in a terminal: it prints the
link, opens the tab and stays up until Ctrl+C. Then tell your agent:

```
Create a RoadRaven roadmap for this task, save it as roadmap.json, then do the work and set each node's status as you go.
```

It runs as long as that agent session (or terminal) does, and shows one
roadmap at a time. Details, limits and the security model:
[Browser mode](docs/mcp-install.md#browser-mode-no-desktop-app).

**Keep it open.** The desktop app runs without an agent session, updates
itself, and sets up Claude Code and OpenCode in one click.

**1. Install.**

Windows x64, PowerShell. Downloads the latest release, verifies it against the
release's `SHA256SUMS`, runs the installer:

```powershell
irm https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.ps1 | iex
```

macOS 14 or newer (Apple Silicon and Intel) and Linux x86_64:

```bash
curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.sh | sh
```

The alpha is unsigned. On the Windows SmartScreen prompt choose **More info**,
then **Run anyway**. On a Mac the line above needs nothing more; RoadRaven has
no paid Apple developer account, so only a
[browser download needs one extra step](#macos). Manual downloads, version pinning, and
checksum steps: [Install details](#install).

**2. Connect Claude Code.** Launch RoadRaven. The first-run **Setup Wizard**
installs the Claude Code plugin (tools, skills and the terminal pane) with one
click, no commands. It connects OpenCode too. Restart your agent and it is live.

**3. Try it.** Open a sample from the Welcome screen, then tell Claude Code:

```
Read the open RoadRaven roadmap, pick the first todo node, do the work, and set its status as you go.
```

Nodes change colour on the canvas as the agent works. That is the whole idea.

## Done, with proof

![Left: an agent's calls and the answers it gets. Right: its card in RoadRaven. The agent sets "Delivery price" to done and is refused; a question asks whether RoadRaven may run "node --test", with an Allow button; the check passes and the card turns green and says "Proven at" and a commit; after the next commit it says "Proof is old"](screenshots/node-checks/live.gif)

Give a node a **check**, and an agent's "done" is refused until the check has
passed for the current commit.

1. **The agent says done.** It is refused, and told why.
2. **You allow the command, once.** Nothing runs before you do.
3. **The check passes.** The card says **Proven at**, and the commit.
4. **The next change makes the proof old.** Once a commit has changed the
   project, the card says so, until the check has passed again.

What a check can ask for, and the card you get:

<table>
<tr><td width="58%">

**The tests must pass**

```json
"check": { "run": ["node", "--test"] }
```

</td><td><img src="screenshots/node-checks/tests-pass.png" width="272" alt="A green card: Delivery price, Completed, Proven at a commit"></td></tr>
<tr><td>

**The tests must pass, and the acceptance tests stay as they are**

```json
"check": {
  "run": ["node", "--test"],
  "files": { "unchanged": ["tests/acceptance/**"] }
}
```

Here one of them was switched off. The test run alone ends well; the check
fails and names the file.

</td><td><img src="screenshots/node-checks/tests-untouched.png" width="272" alt="A card still in work: Card payments, Building, Check failed"></td></tr>
<tr><td>

**The pull request is merged**

```json
"check": { "pr": "merged" }
```

The one linked to the node, here #72 of this repository. Uses the `gh` command.

</td><td><img src="screenshots/node-checks/pr-merged.png" width="272" alt="A green card: Show other tools' plans, pull request 72, Completed, Proven at a commit"></td></tr>
</table>

A green node means its check passed, at that commit, and an agent that says done
on an old proof is refused. A proof is as good as the test behind it.

To try it, open the **Node Checks** sample from the Welcome screen, or read
[what happened when a protected test was wrong](docs/node-checks.md). Every
option, and what a check does not protect against:
[Node checks and proof](docs/node-proof.md).

## Already have a plan?

![Three plans, from GSD, BMAD and a markdown checklist, each beside RoadRaven in a browser tab: GSD writes a plan's summary file, a BMAD ticket's status changes to done, a checklist box is ticked, and each time the matching card turns done a moment later](screenshots/plan-readers/live.gif)

The tree follows your plan files. Change the plan in its own file: an edit made
in the tree is put back.

In a folder that has plan files (Node.js >= 24):

```bash
npx -y @roadraven/mcp serve
```

It reads **spec-kit**, **GSD**, **BMAD**, **Task Master**, **Backlog.md** and
**markdown checklists**. Plain bullets without a checkbox are not read, some
project layouts are not picked up, and a server your agent starts does not
follow plan files: run the command yourself. A plan file that cannot be read
keeps its cards only while RoadRaven keeps running, and no copy of your plan
files is kept outside the project. Details, and pictures for all
six: [Plan readers](docs/plan-readers.md).

![Left: a BMAD ticket list and two result files for a bike shop. Right: the same plan in RoadRaven's browser tab, an initiative with its epics and stories coloured done, in progress, built, blocked and planned](screenshots/plan-readers/bmad.png)

## Screenshots

![A delivery flow as one roadmap's own statuses: Backlog, Ready, In Development, Code Review, Testing, Awaiting Release, Released and Blocked, each in its own colour on a feature tree with pull request pills, and the Change Status menu listing the same eight](screenshots/sdlc-flow-dark.png)

## Why RoadRaven

- **Plan-as-file.** The roadmap is plain JSON in your repo. Diffable, reviewable, yours. No database, no proprietary format.
- **Live status from anything.** Any process that can open a WebSocket updates a node. A GitHub Action finishes, the node turns green. Claude Code completes a task, the node updates.
- **Agents keep it current.** An agent creates, edits, moves and deletes nodes through 23 MCP tools. It sets status and appends progress notes as it works. You watch.
- **Linked to the code.** A node links to its branch and pull request. The pill on its card opens the pull request in the browser.
- **Local-first.** Binds to `127.0.0.1`, works air-gapped. Nothing leaves your machine.
- **Keyboard-first.** Navigate and edit the whole tree without the mouse.
- **Your statuses and your shape.** Each roadmap defines its own statuses, types and hierarchy. Every status belongs to one of four categories (open, active, waiting, done), so progress counts and agents work with any status set.


## Connect an MCP host

Pick one:

| | Tools | [Skills](#skills) | [Pane](#claude-code-hud) | Without the app |
|---|:---:|:---:|:---:|---|
| **Setup Wizard**, Claude Code (recommended) | ✅ | ✅ | ✅ | `app_not_running` |
| **Setup Wizard**, OpenCode | ✅ | ✅ | – | `app_not_running` |
| **Claude Code plugin** by hand | ✅ | ✅ | ✅ | `app_not_running` |
| **`npx`**, any MCP host | ✅ | – | – | runs [in the browser](docs/mcp-install.md#browser-mode-no-desktop-app) |

**Setup Wizard.** Opens on first launch, and any time from the ⚙ button in the
top bar. For Claude Code it installs the plugin, so you can skip the commands
below. If that fails, it sets up the tools only and shows the commands to run
yourself. For OpenCode it registers the MCP server and installs the same two
skills. Other servers you have configured are left alone.

**Claude Code plugin by hand.** Only if you skipped the wizard or it could not
install the plugin. Requires **Node.js >= 24** and the RoadRaven app (0.9.3 or
later), launched at least once, because the plugin runs the app's own copy of
the MCP server. From inside Claude Code:

```
/plugin marketplace add Shuffzord/RoadRaven
/plugin install roadraven@roadraven
```

Claude Code doesn't refresh third-party marketplaces on its own: turn on
auto-update for `roadraven` in `/plugin` → Marketplaces, or run
`/plugin marketplace update roadraven` before `/plugin update
roadraven@roadraven` when the app tells you the plugin is out of date. That
update brings new skills and the HUD; the MCP server already updates with
the app.

**Any other MCP host.** Requires **Node.js >= 24**. Pin the version that
matches your installed app (the app warns when the versions differ):

```bash
claude mcp add -s user roadraven -- npx -y @roadraven/mcp@0.9.7
```

**Tell Claude to use it.** Tools alone give Claude no reason to plan in the
roadmap. This adds a short RoadRaven section to a `CLAUDE.md`, asking first
whether to put it in the current project or in `~/.claude/CLAUDE.md` for every
project. Safe to re-run; it updates its own block and touches nothing else:

```bash
npx -y @roadraven/mcp@0.9.7 init
```

Cursor, Codex, Copilot, Gemini, OpenCode, version-mismatch handling, and a
build-from-source path: [MCP install guide](docs/mcp-install.md).

Writing your own producer (a CI job, a script, a bot)? The Event API contract
is in the [plugin authoring guide](docs/plugin-authoring.md).
`@roadraven/core` (Zod schemas and types) is not on npm yet; build it from source.

## Skills

The Claude Code plugin brings two skills. The Setup Wizard installs them for
OpenCode too, where their names have no `roadraven:` in front.
`roadraven:orchestrate` plans a piece of work as a roadmap tree and runs it
phase by phase with sub-agents; `roadraven:work-node` is how each task claims a
node, checkpoints into it and reports. Details in the [plugin README](plugins/claude-code/README.md). Try:

```
Plan the CSV export feature as a roadmap in RoadRaven and run it phase by phase.
```

## Claude Code HUD

A **mod** for Claude Code: a brand-new kind of extension that changes Claude Code's own interface, here a live RoadRaven pane inside your terminal session.

- Live agents per node, with model, effort and current action
- UAT checks you pass or fail in a batch, which wakes the orchestrator
- Backlog **Run** / **Next** buttons
- Follows the app theme


![A rendering, not a screenshot, of the RoadRaven pane beside a Claude Code chat: active work with agents, a blocked task waiting for you, UAT checks with Pass and Fail, and a backlog with Run and Next, drawn from the mod's own code on a sample roadmap](screenshots/hud-pane-render.png)

Ships with the plugin. [Details →](plugins/roadraven-hud/README.md)

## Install

Download from [GitHub Releases](https://github.com/Shuffzord/RoadRaven/releases/latest).
Every release since v0.8.0 ships a `SHA256SUMS` file.

**Windows x64.** The one-liner above, or by hand:

1. Download `win-x64-RoadRaven-Setup.zip` and `SHA256SUMS`. Check the download (prints `True` when it matches):
   `(Get-FileHash win-x64-RoadRaven-Setup.zip).Hash -eq (Select-String -SimpleMatch '  win-x64-RoadRaven-Setup.zip' SHA256SUMS).Line.Split(' ')[0]`
2. Extract the zip and run `RoadRaven-Setup.exe`.
3. SmartScreen: **More info**, then **Run anyway**. RoadRaven is unsigned in the alpha.

RoadRaven renders through the system WebView2 runtime on Windows, so the
download carries no bundled browser engine. Pin a version with
`$env:ROADRAVEN_VERSION = 'v0.9.7'` before the one-liner.

<a id="macos"></a>**macOS 14 or newer.** The one-liner above puts `RoadRaven.app` in
Applications and starts it, without a warning. By hand:

1. Download `macos-arm64-RoadRaven.dmg` (Apple Silicon) or
   `macos-x64-RoadRaven.dmg` (Intel), open it and copy RoadRaven to
   Applications.
2. macOS says it could not verify the app, because RoadRaven has no paid Apple
   developer account. Click **Done**, then either open **System Settings →
   Privacy & Security** and click **Open Anyway** next to RoadRaven, or run
   `xattr -dr com.apple.quarantine /Applications/RoadRaven.app`.

Chromium (CEF) ships bundled. Pin a version with `ROADRAVEN_VERSION=` in front
of `sh`, as on Linux.

**Linux x86_64.** The one-liner above, or by hand:

```bash
sha256sum -c SHA256SUMS --ignore-missing
tar -xzf linux-x64-RoadRaven-Setup.tar.gz
chmod +x ./installer
./installer
```

The installer puts the app under `~/.local/share/` and creates a desktop
shortcut. Chromium (CEF) ships bundled, so no system browser dependency. Pin
a version with `ROADRAVEN_VERSION=v0.9.7` in front of `sh`.

Once installed, RoadRaven checks GitHub Releases for updates and asks before
downloading one.

## Status

> **Alpha (v0.9.7).** Core editing and the live Event API work today. The data
> format, APIs, and packaging may still change before v1.0. Bug reports and
> feature requests are very welcome via [Issues](https://github.com/Shuffzord/RoadRaven/issues).

| Shipped as of v0.9.7 | Next |
|---|---|
| Browser mode: `npx @roadraven/mcp` runs RoadRaven in a browser tab with no desktop app (measured on Linux; macOS and Windows not yet) | Code signing |
| Tree canvas, keyboard editor, side-panel markdown notes and metadata | Drag-and-drop reparenting |
| Atomic autosave, `$ref` split files, File menu, Outline navigator | `@roadraven/core` and `@roadraven/react` on npm |
| Event API over WebSocket, agent-safe writes (optimistic locking, batch updates) | `.deb` packaging |
| MCP server on npm, Setup Wizard, Claude Code plugin with orchestrate and work-node skills and the HUD mod | |
| 8 themes with WCAG contrast gates, user theme files, in-app theme editor | |
| In-app updates: checks on launch, asks before downloading, restart to install | |
| macOS, Windows and Linux installers with verified checksums | |
| Undo / redo, status ribbons, per-file layout knobs, draggable custom layout, persistent collapse | |

Full feature list and keyboard reference: [docs/features.md](docs/features.md).
Release history: [CHANGELOG.md](CHANGELOG.md).

## Documentation

- [Features and keyboard reference](docs/features.md)
- [MCP install guide](docs/mcp-install.md)
- [Plan readers: other tools' plan files as a tree](docs/plan-readers.md)
- [Plugin authoring guide](docs/plugin-authoring.md) (write your own Event Producer)
- [Architecture overview](docs/architecture-overview.md)
- [Development guide](docs/development-guide.md)
- [Design system](docs/design-system.md)
- [Logging](docs/logging.md)

## Contributing

RoadRaven is built on [Electrobun](https://blackboard.sh/electrobun/) (not
Electron) with Bun as the runtime. Local setup, test commands, code style,
and project conventions are in [CONTRIBUTING.md](./CONTRIBUTING.md).

```bash
bun install
bun run dev:hmr       # Vite HMR + Electrobun
bun run verify        # tests + typecheck + build + lint
```

## A note from the creator

I built RoadRaven to scratch my own itch. When you're working on something with a
lot of moving parts, your plan and your actual work drift apart fast. The plan
lives in a doc or in your head, while the real state is scattered across terminals,
CI, and AI agents. The doc is out of date the moment you write it, and slowly turns
into fiction.

It started as a personal study- and project-tracker. The moment it clicked was
watching nodes flip status on their own as Claude Code worked through tasks. I
hadn't touched anything, I just opened the app and the current state was right
there. That's the whole idea: **your plan, watching itself.**

If you have ideas, hit rough edges, or want a node to watch something I haven't
thought of yet, please open an [issue](https://github.com/Shuffzord/RoadRaven/issues)
or a PR.

— [Shuffzord](https://github.com/Shuffzord)

## License

[Functional Source License 1.1, MIT future license](./LICENSE) (FSL-1.1-MIT),
the same license Sentry uses. In plain words:

- **You can use it for anything**, at home or at work, free, including
  inside a company. Modify it, fork it, ship it with your own tools.
- **The one thing you can't do** is sell or host RoadRaven itself (or a thin
  fork of it) as a competing product.
- **Every release turns into plain MIT two years after it ships**, automatically.
  Nothing is locked away forever.

Not OSI "open source", but close: source-available, free to use, MIT in time.
