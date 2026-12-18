# @roadraven/mcp — RoadRaven for Claude Code

The MCP server and Claude Code plugin for [RoadRaven](https://github.com/Shuffzord/RoadRaven),
a local desktop app that shows your project's plan as a tree and updates it
live as the work happens. The server gives an agent 22 tools to read the open
roadmap, create, edit, move and delete nodes, and set their status. The
plugin adds two skills that tell Claude how to use those tools to plan and
run real work.

Source-available, FSL-1.1-MIT.

## The app must be running

Every tool talks to the RoadRaven desktop app over a local connection on
`127.0.0.1`. With the app closed, tools return `app_not_running`; with no
roadmap open, `no_file_loaded`. The app only opens or saves files where you
already work, so a request for another path returns `path_not_permitted`.
Install the app first: see [Install](https://github.com/Shuffzord/RoadRaven#install).

## What it does on your machine

- **Runs the MCP server the RoadRaven app installed** (`mcp/roadraven-mcp.mjs` in RoadRaven's user-data folder) as a local stdio MCP server, through the plugin's `launcher.mjs`. The app updates that copy each time it starts, so the plugin always runs the app's own server version, even if the plugin itself is older. Without the app installed, the server exits with a message saying to install it.
- **Reads one file:** `event-api.json` in RoadRaven's user-data folder (`~/.config/RoadRaven` on Linux, `%LOCALAPPDATA%\RoadRaven` on Windows), which the desktop app writes with its local port.
- **Connects only to the RoadRaven desktop app**, over a WebSocket on `127.0.0.1`, to read and edit the open roadmap. It sends nothing anywhere else and collects no telemetry.
- **Writes files only when you run `npx @roadraven/mcp init` yourself:** it offers to add a short RoadRaven section to a `CLAUDE.md`, and asks first.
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
claude mcp add -s user roadraven -- npx -y @roadraven/mcp@0.9.3
```

To add a short RoadRaven section to a `CLAUDE.md` (it asks whether to use
the current project or `~/.claude/CLAUDE.md`), run
`npx -y @roadraven/mcp@0.9.3 init`.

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
