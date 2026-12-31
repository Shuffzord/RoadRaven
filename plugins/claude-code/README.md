# @roadraven/mcp — RoadRaven for Claude Code

The MCP server and Claude Code plugin for [RoadRaven](https://github.com/Shuffzord/RoadRaven),
which shows your project's plan as a tree and updates it live as the work
happens, in its desktop app or in a browser tab. The server gives an agent 23 tools to read the open
roadmap, create, edit, move and delete nodes, and set their status. The
plugin adds two skills that tell Claude how to use those tools to plan and
run real work.

Source-available, FSL-1.1-MIT.

## Two ways to run it

**Start now.** `npx @roadraven/mcp` opens RoadRaven in your browser. Nothing
to install.

```bash
claude mcp add roadraven -- npx -y @roadraven/mcp
```

With no desktop app running, the server runs RoadRaven in its own process
(browser mode). It holds the roadmap, saves it with the same checks as the
app, and serves the canvas at `http://127.0.0.1:47921`. A browser tab opens
on the first roadmap call; agents keep working with no tab open, so it also
runs in cloud and CI sessions. Run `npx -y @roadraven/mcp` in a terminal to
start it by hand (`--no-open`, `--port <n>`). macOS, Windows and Linux. It
runs as long as that agent session or terminal does, and shows one roadmap
at a time for the whole machine.

**Keep it open.** The [desktop app](https://github.com/Shuffzord/RoadRaven#install)
(Windows and Linux) runs without an agent session, updates itself, and sets
up Claude Code and OpenCode in one click. When it is running, every tool
talks to it over a local connection on `127.0.0.1` and no browser tab is
used.

In both: with no roadmap open, tools return `no_file_loaded`, and a request
for a file outside the permitted folder returns `path_not_permitted`. In
browser mode the permitted folder is the one the server was started in (or
`ROADRAVEN_WORKSPACE`), and a new roadmap has no file until the agent calls
`saveFileAs`. The Claude Code plugin below runs the copy of the server that
the desktop app installs, which has no browser mode: with the app closed it
returns `app_not_running`.

Full description and security model:
[Browser mode](https://github.com/Shuffzord/RoadRaven/blob/master/docs/mcp-install.md#browser-mode-no-desktop-app).

## Already have a plan?

![Three plan files, from GSD, BMAD and a markdown checklist, each beside RoadRaven in a browser tab: a box is ticked in the file, and a moment later the matching card turns done](https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/screenshots/plan-readers/live.gif)

In a folder with plan files from **spec-kit**, **GSD**, **BMAD**, **Task
Master**, **Backlog.md** or **markdown checklists**, run:

```bash
npx -y @roadraven/mcp serve
```

The tree follows your plan files. Change the plan in its own file: an edit made
in the tree is put back. Plan readers are in releases that list them in the
[CHANGELOG](https://github.com/Shuffzord/RoadRaven/blob/master/CHANGELOG.md).

Plain bullets without a checkbox are not read, some project layouts are not
picked up, and a server your agent starts does not follow plan files. A file
that cannot be read (too big, not permitted, broken or in a merge conflict)
shows what it last said only while RoadRaven keeps running. Nothing is carried
across a restart: the file is then left out and named, except that a conflicted
checklist shows both sides. No copy of your plan files is kept outside the
project.

[How each tool's files become cards](https://github.com/Shuffzord/RoadRaven/blob/master/docs/plan-readers.md).

## What it does on your machine

- **Runs the MCP server the RoadRaven app installed** (`mcp/roadraven-mcp.mjs` in RoadRaven's user-data folder) as a local stdio MCP server, through the plugin's `launcher.mjs`. The app updates that copy each time it starts, so the plugin always runs the app's own server version, even if the plugin itself is older. Without the app installed, the server exits with a message saying to install it.
- **Reads one file:** `event-api.json` in RoadRaven's user-data folder (`~/.config/RoadRaven` on Linux, `%LOCALAPPDATA%\RoadRaven` on Windows), which the desktop app writes with its local port.
- **Connects only to RoadRaven on this machine** (the desktop app, or the browser-mode host), over a WebSocket on `127.0.0.1`, to read and edit the open roadmap. It sends nothing anywhere else and collects no telemetry.
- **In browser mode it listens on `127.0.0.1` only** and writes three files in the user-data folder: `event-api.json` (its port), `host.lock`, and `browser-token` (the secret every connection needs; readable by you only). It reads and writes roadmap files only where the agent or you open them.
- **In your project, writes only when you ask:** `serve` or `plans` in a folder with plan files keeps a `.roadraven/plans.roadmap.json` there (the plan files themselves are only read), and `npx @roadraven/mcp init` offers to add a short RoadRaven section to a `CLAUDE.md`, asking first.
- The skills are instructions for Claude; they run nothing on their own.

## Install

Three ways, easiest first.

**Setup Wizard.** Launch RoadRaven. The first-run Setup Wizard detects Claude
Code and OpenCode and registers this server with one click. Re-open it from
the ⚙ button in the top bar. If the Claude Code plugin below is already
installed, the wizard defers to it.

**Claude Code plugin.** Requires Node.js >= 24 and RoadRaven 0.9.3 or
later, launched once. From inside Claude Code:

```
/plugin marketplace add Shuffzord/RoadRaven
/plugin install roadraven@roadraven
```

**Any other MCP host.** Requires Node.js >= 24. Pin the version that matches
your installed app (the app warns on a major.minor mismatch):

```bash
claude mcp add -s user roadraven -- npx -y @roadraven/mcp@0.9.5
```

To add a short RoadRaven section to a `CLAUDE.md` (it asks whether to use
the current project or `~/.claude/CLAUDE.md`), run
`npx -y @roadraven/mcp@0.9.5 init`.

## Skills

The skills ship with the Claude Code plugin install only. The Setup Wizard
and `npx` paths give you the tools without them.

**`roadraven:orchestrate`** turns a request into a roadmap tree (goal,
phases, tasks), writes a brief per phase, hands each phase to a sub-agent,
re-runs your project's own checks to verify the result, and keeps node
status current while you watch.

```
Plan the CSV export feature as a roadmap in RoadRaven and run it phase by phase.
```

**`roadraven:work-node`** is how one task gets done: claim a node, set it in
progress, checkpoint into its notes, touch only the files the brief names,
prove a fix with a failing test first, run the checks, report, and hand the
node back at `review` (or leave it active when the roadmap has no `review`);
the orchestrator or the human sets the done status.

```
Pick up the first not-started node in the open roadmap, do the work, and keep its status current.
```

The orchestrate skill writes several nodes at once with `updateNodes`: one all-or-nothing
call of up to 100 items. An item can set `status`, `notes`, a `metadata` patch
and a `git` link patch together. With `notesMode: "append"` the notes are
added after the existing ones instead of replacing them. The answer carries the
final `revision` and `results`, one `{ nodeId, changed }` per item. If an item
fails, nothing is applied: the `batch_validation_failed` answer lists each
failed item with `index`, `nodeId`, `code`, `field` and `value`.

A node's branch and pull request live in its `git` field, `{ repo, branch, pr,
head }`. `createNode` and `updateNodes` set it (a `null` value deletes that key,
`git: null` removes the link; a value that does not fit is `invalid_git`),
`getNode` and `findNodes` return it, and `findNodes` filters with `branch` and
`hasPr`. Links kept in the older metadata keys `branch`, `pr`, `pr_url` and `head`
are read as well.

Each roadmap defines its own statuses, and each status has a category: `open`,
`active`, `waiting` or `done`. `getStatusConfig` lists them as `{ id, label,
color?, category }`; a new roadmap has `not-started`, `building`, `review`,
`blocked` and `completed`, and one without a status list has the older four
(`in-progress` instead of `building` and `review`). `createNode`,
`updateNodeStatus` and `updateNodes` take any listed id, or a category name for
the roadmap's first status of that category; anything else is `invalid_status`
with the valid ids in its hint. `findNodes` filters by `category`, and
`createRoadmap` gives a custom id in its `statusConfig` a required `category`.

`getOpenFile` also returns `appVersion` and `supportedTools`. These options need
app 0.9.3 or newer: `notesMode`, `git`, `branch` and `hasPr`. Against an older app
the call is not sent and answers `version_mismatch`, saying which version is
needed and which the app and the plugin run.

Both skills find your project's test, lint and build commands from its README,
package manifest or CI config, so they work in any language. If the app is
not running they ask you once to start it, then fall back to a markdown
worklog and say so.

More: [MCP install guide](https://github.com/Shuffzord/RoadRaven/blob/master/docs/mcp-install.md),
[plugin authoring guide](https://github.com/Shuffzord/RoadRaven/blob/master/docs/plugin-authoring.md).
