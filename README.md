# RoadRaven

**A live task tree for AI coding agents.** Claude Code, or any MCP host, plans
the work as a tree on your desktop. Each node changes status by itself as the
work happens. The plan that watches itself.

[![Latest release](https://img.shields.io/github/v/release/Shuffzord/RoadRaven?label=release&color=blue)](https://github.com/Shuffzord/RoadRaven/releases/latest)
[![License: FSL-1.1-MIT](https://img.shields.io/badge/license-FSL--1.1--MIT-blue.svg)](#license)
[![Platform: Windows | Linux](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue.svg)](#install)
[![MCP server on npm](https://img.shields.io/npm/v/%40roadraven%2Fmcp?label=%40roadraven%2Fmcp)](https://www.npmjs.com/package/@roadraven/mcp)

**[Watch it run in your browser](https://shuffzord.github.io/RoadRaven/demo/)**: a scripted agent run on the real canvas, nothing to install.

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

With the [Claude Code plugin](#skills-for-claude-code) installed, you give
Claude Code a feature and it runs like this:

1. **Plan.** The `orchestrate` skill breaks the request into a tree of goal,
   phases and tasks.
2. **Run.** Each phase goes to a sub-agent. Its node turns active when work
   starts and moves to review when the agent hands it back.
3. **Supervise.** Checks that need a human appear as UAT items in the
   [RoadRaven pane](#claude-code-hud) inside Claude Code. You pass or fail
   them, and the orchestrator continues from your answer.

Any other MCP host gets the same tree and the 22 tools, without the skills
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

**1. Install** (Windows and Linux today; macOS is [next](#status)).

Windows x64, PowerShell. Downloads the latest release, verifies it against the
release's `SHA256SUMS`, runs the installer:

```powershell
irm https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.ps1 | iex
```

Linux x86_64:

```bash
curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.sh | sh
```

The alpha is unsigned, so on the Windows SmartScreen prompt choose
**More info**, then **Run anyway**. Manual downloads, version pinning, and
checksum steps: [Install details](#install).

**2. Connect Claude Code.** Launch RoadRaven. The first-run **Setup Wizard**
detects Claude Code and OpenCode and registers the bundled MCP server with one
click. No commands, works offline. Restart your MCP host and the tools are live.

**3. Try it.** Open a sample from the Welcome screen, then tell Claude Code:

```
Read the open RoadRaven roadmap, pick the first todo node, do the work, and set its status as you go.
```

Nodes change colour on the canvas as the agent works. That is the whole idea.

## Already have a plan?

![Three plan files, from GSD, BMAD and a markdown checklist, each beside RoadRaven in a browser tab: a box is ticked in the file, and a moment later the matching card turns done](screenshots/plan-readers/live.gif)

The tree follows your plan files. Change the plan in its own file: an edit made
in the tree is put back.

In a folder that has plan files (Node.js >= 24):

```bash
npx -y @roadraven/mcp serve
```

Plan readers are in releases that list them in the [CHANGELOG](CHANGELOG.md).

It reads **spec-kit**, **GSD**, **BMAD**, **Task Master**, **Backlog.md** and
**markdown checklists**. Plain bullets without a checkbox are not read, some
project layouts are not picked up, and a server your agent starts does not
follow plan files: run the command yourself. A plan file that cannot be read
keeps its cards only while RoadRaven keeps running, and no copy of your plan
files is kept outside the project. Details, and pictures for all
six: [Plan readers](docs/plan-readers.md).

![Left: a BMAD sprint status file and a story for a bike shop. Right: the same plan in RoadRaven's browser tab, epics, stories and tasks coloured done, in progress and backlog](screenshots/plan-readers/bmad.png)

## Screenshots

![A delivery flow as one roadmap's own statuses: Backlog, Ready, In Development, Code Review, Testing, Awaiting Release, Released and Blocked, each in its own colour on a feature tree with pull request pills, and the Change Status menu listing the same eight](screenshots/sdlc-flow-dark.png)

## Why RoadRaven

- **Plan-as-file.** The roadmap is plain JSON in your repo. Diffable, reviewable, yours. No database, no proprietary format.
- **Live status from anything.** Any process that can open a WebSocket updates a node. A GitHub Action finishes, the node turns green. Claude Code completes a task, the node updates.
- **Agents keep it current.** An agent creates, edits, moves and deletes nodes through 22 MCP tools. It sets status and appends progress notes as it works. You watch.
- **Linked to the code.** A node links to its branch and pull request. The pill on its card opens the pull request in the browser.
- **Local-first.** Binds to `127.0.0.1`, works air-gapped. Nothing leaves your machine.
- **Keyboard-first.** Navigate and edit the whole tree without the mouse.
- **Your statuses and your shape.** Each roadmap defines its own statuses, types and hierarchy. Every status belongs to one of four categories (open, active, waiting, done), so progress counts and agents work with any status set.


## Connect an MCP host

Three ways, easiest first. With the desktop app running, tools talk to it
over the local Event API. Without it, a server started with
`npx @roadraven/mcp` runs RoadRaven [in the browser](docs/mcp-install.md#browser-mode-no-desktop-app)
instead; the Setup Wizard's and the plugin's copy of the server needs the app
and returns `app_not_running` otherwise.

**Setup Wizard (recommended).** Described in [60-second start](#60-second-start).
Re-open it any time from the ⚙ button in the top bar. It writes to
`~/.claude.json` (Claude Code) and `~/.config/opencode/opencode.json`
(OpenCode) without touching other servers you have configured. If the Claude
Code plugin below is already installed, the wizard defers to it.

**Claude Code plugin.** Requires **Node.js >= 24** and the RoadRaven app
(0.9.3 or later), launched at least once: the plugin runs the MCP server the
app installs and updates, so the two never run different versions. From
inside Claude Code:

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
claude mcp add -s user roadraven -- npx -y @roadraven/mcp@0.9.5
```

**Tell Claude to use it.** Tools alone give Claude no reason to plan in the
roadmap. This adds a short RoadRaven section to a `CLAUDE.md`, asking first
whether to put it in the current project or in `~/.claude/CLAUDE.md` for every
project. Safe to re-run; it updates its own block and touches nothing else:

```bash
npx -y @roadraven/mcp@0.9.5 init
```

Cursor, Codex, Copilot, Gemini, OpenCode, version-mismatch handling, and a
build-from-source path: [MCP install guide](docs/mcp-install.md).

Writing your own producer (a CI job, a script, a bot)? The Event API contract
is in the [plugin authoring guide](docs/plugin-authoring.md).
`@roadraven/core` (Zod schemas and types) is not on npm yet; build it from source.

## Skills for Claude Code

The Claude Code plugin install also brings two skills (the Setup Wizard and
`npx` paths give the tools only). `roadraven:orchestrate` plans a piece of
work as a roadmap tree and runs it phase by phase with sub-agents;
`roadraven:work-node` is how each task claims a node, checkpoints into it and
reports. Details in the [plugin README](plugins/claude-code/README.md). Try:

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

Ships with the plugin: `/plugin install roadraven@roadraven`. [Details →](plugins/roadraven-hud/README.md)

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
`$env:ROADRAVEN_VERSION = 'v0.9.5'` before the one-liner.

**Linux x86_64.** The one-liner above, or by hand:

```bash
sha256sum -c SHA256SUMS --ignore-missing
tar -xzf linux-x64-RoadRaven-Setup.tar.gz
chmod +x ./installer
./installer
```

The installer puts the app under `~/.local/share/` and creates a desktop
shortcut. Chromium (CEF) ships bundled, so no system browser dependency. Pin
a version with `ROADRAVEN_VERSION=v0.9.5` in front of `sh`.

Once installed, RoadRaven checks GitHub Releases for updates and asks before
downloading one.

## Status

> **Alpha (v0.9.5).** Core editing and the live Event API work today. The data
> format, APIs, and packaging may still change before v1.0. Bug reports and
> feature requests are very welcome via [Issues](https://github.com/Shuffzord/RoadRaven/issues).

| Shipped as of v0.9.5 | Next |
|---|---|
| Browser mode: `npx @roadraven/mcp` runs RoadRaven in a browser tab with no desktop app (measured on Linux; macOS and Windows not yet) | macOS installer |
| Tree canvas, keyboard editor, side-panel markdown notes and metadata | Code signing |
| Atomic autosave, `$ref` split files, File menu, Outline navigator | Drag-and-drop reparenting |
| Event API over WebSocket, agent-safe writes (optimistic locking, batch updates) | `@roadraven/core` and `@roadraven/react` on npm |
| MCP server on npm, Setup Wizard, Claude Code plugin with orchestrate and work-node skills and the HUD mod | `.deb` packaging |
| 8 themes with WCAG contrast gates, user theme files, in-app theme editor | |
| In-app updates: checks on launch, asks before downloading, restart to install | |
| Windows and Linux installers with verified checksums | |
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
