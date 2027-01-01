---
title: MCP Install Guide
nav_order: 8
layout: default
---

# Connect an MCP host to RoadRaven

> **Requires Node.js >= 24** for every install path below that runs `npx -y
> @roadraven/mcp` (the package ships as a published npm binary, `roadraven-mcp`).
> With the RoadRaven desktop app running, every tool call talks to it over the
> local Event API (`127.0.0.1`). With no app running, a server started with
> `npx @roadraven/mcp` runs RoadRaven in the browser instead: see
> [Browser mode](#browser-mode-no-desktop-app). Only the copy of the server
> that the app installs (Setup Wizard, Claude Code plugin) still answers
> `app_not_running` when the app is closed.
>
> Every command below pins the exact version, `0.9.7`. Pin the version
> that matches your installed app: the app warns when the server's major.minor
> differs from its own (see [Version mismatch](#version-mismatch)).

Pick the section for your MCP host below. If you'd rather skip all of this,
use the built-in Setup Wizard instead — see the main
[README](https://github.com/Shuffzord/RoadRaven#connect-an-mcp-host): launch
RoadRaven, and with one click it installs the Claude Code plugin below, and
registers the server and installs the two skills for OpenCode. If the plugin
cannot be installed, the wizard registers the server only and shows the commands
to run yourself.

## Claude Code

**Plugin.** The Setup Wizard runs these two for you. By hand, from inside
Claude Code:

```
/plugin marketplace add Shuffzord/RoadRaven
/plugin install roadraven@roadraven
```

The plugin also installs the Claude Code HUD (`roadraven-hud`), a live RoadRaven pane in the session.

Since 0.9.3 the plugin does not download the server from npm. It runs the
copy the RoadRaven app installs and updates at every start
(`%LOCALAPPDATA%\RoadRaven\mcp\roadraven-mcp.mjs` on Windows,
`~/Library/Application Support/RoadRaven/mcp/` on macOS,
`~/.config/RoadRaven/mcp/` on Linux), so the plugin and the app always run
the same server version. Install the app and launch it once before the
plugin; without that copy the server exits with a message saying so. It
also refuses a copy written by a RoadRaven app older than a fixed minimum,
now 0.9.3 (so any copy written by RoadRaven 0.9.2 or older), naming the file,
its version and the RoadRaven version to install. A newer plugin runs with an
older app as long as the app is at that minimum: the minimum moves only when
the server changes in a way the plugin depends on, not with every release.

**Developing RoadRaven.** In Preferences › Integrations, set *MCP dev
checkout* to a local RoadRaven checkout and restart the app. The installed
copy then runs that checkout's build (`plugins/claude-code/dist/index.js`;
build it with `bun run --cwd plugins/claude-code build`) for every agent,
the plugin included. Clear the field and restart to go back.

**CLI one-liner.** `-s user` registers it for every project, like the Setup
Wizard and the plugin do (`claude mcp add` defaults to the current project only):

```bash
claude mcp add -s user roadraven -- npx -y @roadraven/mcp@0.9.7
```

**Raw config.** Add this to `~/.claude.json` (or a project's `.mcp.json`) by hand:

```json
{
  "mcpServers": {
    "roadraven": {
      "command": "npx",
      "args": ["-y", "@roadraven/mcp@0.9.7"]
    }
  }
}
```

## OpenCode

**Setup Wizard.** In the desktop app. It registers the server and installs the
`orchestrate` and `work-node` skills in `~/.config/opencode/skills/` (on
Windows `%USERPROFILE%\.config\opencode\skills\`). Restart OpenCode
afterwards.

- If you connected OpenCode with RoadRaven 0.9.6 or older, open the wizard with
  ⚙ and install again to get the skills.
- The app keeps the skills current when it updates. It leaves a skill alone
  once you have edited it, and never replaces your own skill of the same name.
  To go back to RoadRaven's version, move the folder out of `skills/` and
  install again.
- If you have a skill named `orchestrate` or `work-node` in another folder that
  OpenCode reads, such as `~/.claude/skills/`, OpenCode uses RoadRaven's. Your
  files stay as they are.
- If you have an `opencode.jsonc`, the wizard leaves it as it is and writes
  `opencode.json` next to it. OpenCode reads both. A `roadraven` entry in your
  `.jsonc`, for example from `opencode mcp add`, wins over the wizard's. The
  wizard tells you; remove that entry to use the app's server.
- To remove the skills, delete those two folders. The app does not put them
  back unless you install again.

The two ways below give you the tools without the skills.

**CLI (interactive).**

```bash
opencode mcp add roadraven
```

Follow the prompts and give it the command `npx -y @roadraven/mcp@0.9.7`.

**Raw config.** OpenCode uses the `mcp` key (not `mcpServers`) and a `command`
array (not a `command` / `args` split). Add this to
`~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "roadraven": {
      "type": "local",
      "command": ["npx", "-y", "@roadraven/mcp@0.9.7"],
      "enabled": true
    }
  }
}
```

## Any other MCP host (Cursor, Codex, Copilot, Gemini, ...)

Any host that speaks the standard MCP stdio transport can run the same
command:

```json
{
  "command": "npx",
  "args": ["-y", "@roadraven/mcp@0.9.7"]
}
```

Consult your host's docs for where that block goes — most read a
`mcpServers` map keyed by server name (`roadraven` is a good default), the
same shape as the Claude Code raw config above.

## Browser mode (no desktop app)

`npx -y @roadraven/mcp` works on macOS, Windows and Linux with nothing else
installed. When the server finds no running desktop app, it starts a host in
its own process:

- **The host holds the roadmap.** It runs the same tool handler, the same
  checks (kill switch, input validation, path allowlist, `$ref` boundary,
  `stale_write` revisions) and the same autosave and file code as the desktop
  app, so the 23 tools behave the same in both modes.
- **The canvas is a browser tab** at `http://127.0.0.1:47921/` (the next free
  port up to 47930 when that one is taken). A tab mirrors the host's
  document and sends your edits back. Open several tabs, or none: agents keep
  working with no tab, which is how it runs in cloud and CI sessions.
- **When the tab opens.** On the first tool call that touches the roadmap, if
  no tab is connected, once per host. Never when `ROADRAVEN_NO_OPEN=1` or
  `CI` is set, in an SSH or cloud session, or on Linux without a display.
  `getEventApiStatus` returns the link as `browserUrl` (with `mode:
  "browser"`).
- **By hand.** `npx -y @roadraven/mcp` in a terminal (or `npx -y
  @roadraven/mcp serve`) starts the host, prints the link and the config
  lines for your agent, opens the tab and runs until Ctrl+C. Options:
  `--no-open`, `--port <n>`.
- **One roadmap at a time, for the whole machine.** The first server becomes
  the host; every later one connects to it, whichever project it was started
  in. They all see and edit the one open roadmap, and the permitted folder is
  the first server's. An agent in a second project is therefore refused
  (`path_not_permitted`) when it opens or saves a file in its own project, and
  can edit the first project's roadmap. Run one project's agents at a time,
  or use the desktop app. When the host's process ends, a surviving server
  takes over and reopens the last roadmap.
- **A new roadmap has no file until `saveFileAs`.** `createRoadmap` makes an
  untitled roadmap in memory. `saveFile` on it answers `save_error` with a
  hint to call `saveFileAs(path)`; after that, edits save on their own. If the
  host stops while an untitled roadmap has edits, or while a file has edits
  that cannot be written to it, the roadmap is written to
  `roadmap-recovered-<date>T<time>.json` in the permitted folder (or in
  `recovered/` in the user-data folder when there is none) and the path is
  printed on the server's error output.
- **With the desktop app.** If the app is running, the server connects to it
  and starts no host. A host that sees the app take over the Event API steps
  down.

What differs from the desktop app:

- **Which files an agent may open.** The desktop app permits the folder of a
  file you opened. Browser mode permits the folder the server was started in
  (your project), or `ROADRAVEN_WORKSPACE`. Started in `/` or your home
  folder, there is no permitted folder until you open a file in the tab.
  A relative path is taken from the folder the agent's own MCP server was
  started in. Symlinks are resolved first, so a link inside the permitted
  folder that points out of it is refused; the desktop app follows it.
- **`saveFileAs`.** The desktop app always shows a native save dialog and
  ignores the agent's path. In browser mode the roadmap is written to the
  agent's path, with or without a tab open. The path must be inside the
  permitted folder, end in `.json`, and not replace a file that is not a
  roadmap. (A tab is usually open, because the server opens one, but nobody
  may be looking at it: a dialog there would leave the agent's save waiting
  until it timed out, with the roadmap still unsaved.) Save As from the tab's
  own File menu shows the page's save dialog.
- **`createRoadmap` looks before it replaces.** The desktop app replaces the
  open roadmap at once. In browser mode a file's edits that autosave has not
  written yet are written first (`autosave_timeout` when they cannot be), and
  a `createRoadmap` that had to wait behind a tab's open Save As dialog
  answers `stale_write` when the roadmap changed in that time. An untitled
  roadmap that did not change is replaced, as in the app.
- **Saving only what changed.** The desktop app's autosave writes the open
  file again two seconds after a load and every thirty seconds. Browser mode
  writes it only when the roadmap has changes the file does not have, so it
  does not undo what an editor or `git` wrote there. `saveFile` on an
  unchanged roadmap answers ok and writes nothing; on a changed one it
  answers once the file is written (`save_error` when it could not be),
  where the desktop app answers ok at once and writes in the background.
- **No Setup Wizard, in-app updater or native menus.** File dialogs are part
  of the page and list folders through the host.

Security model:

- The host listens on `127.0.0.1` only.
- Every request must carry a `Host` header of `127.0.0.1`, `localhost` or
  `[::1]` with the host's port, so a web page that points its own domain at
  your machine (DNS rebinding) is refused. A port-forwarded address must be
  allowed by name: `ROADRAVEN_ALLOWED_HOSTS=my-box.example.dev`.
- A WebSocket from a browser page of any other origin is refused, for the
  tab connection and for the Event API alike.
- Both connections also need a secret token: 32 random bytes kept in
  `browser-token` in the user-data folder (readable by you only). A tab gets
  it in the link the server prints; the page keeps it in the browser's local
  storage for that address and removes it from the address bar. An MCP server
  gets it in the `url` of `event-api.json`, which the host creates readable
  by you only. So another user of the same machine, or a program that only
  knows the port, cannot drive the tools. A producer of your own must connect
  to that `url` as written, not build the address from `port`. The desktop
  app's Event API is unchanged and needs no token.
- The page's files carry no secrets and no roadmap data.

Environment variables:

| Variable | Effect |
|---|---|
| `ROADRAVEN_WORKSPACE` | Folder agents may open and save roadmaps in (default: where the server was started). |
| `ROADRAVEN_FILE` | Roadmap to open when the host starts. |
| `ROADRAVEN_NO_OPEN=1` | Never open a browser tab. |
| `ROADRAVEN_ALLOWED_HOSTS` | Extra host names the server answers to, comma-separated. |
| `ROADRAVEN_EVENT_PORT` | Port to listen on; only that port is tried. |

## Version mismatch

When the MCP server connects, RoadRaven compares its version with the app's.
If the major.minor differs, a toast says so and tells you what to do; where
there is a command, it has a **Copy** button. The fix depends on how the
server was installed (the server reports this itself since v0.8):

- **Setup Wizard.** Nothing to reinstall: at startup RoadRaven updates its
  installed copy of the server
  (`%LOCALAPPDATA%\RoadRaven\mcp\roadraven-mcp.mjs` on Windows) to the one
  bundled with the app. Restart your agent session so it loads the new copy.
  If there's no wizard copy to update, re-run the Setup Wizard and install
  the integration.
- **Claude Code plugin, 0.9.3 or later.** It runs the app's copy, which the
  app already updated: restart Claude Code.
- **Claude Code plugin, 0.9.2 or earlier.** Update the plugin, then restart Claude Code:

  ```
  claude plugin marketplace update roadraven
  claude plugin update roadraven@roadraven
  ```

- **npm (`npx`).** Re-register the server pinned to the app's version (the
  toast fills it in), then restart your agent:

  ```
  claude mcp remove roadraven
  claude mcp add -s user roadraven -- npx -y @roadraven/mcp@<app version>
  ```

If the server is *newer* than the app, update RoadRaven instead — the toast
shows the installer one-liner for your platform.

## Tell Claude to use the roadmap

Registering the server gives Claude the tools but no reason to call them.
`init` adds a short RoadRaven planning section to a `CLAUDE.md`. It asks
whether to write to the current project's `./CLAUDE.md` or to
`~/.claude/CLAUDE.md` (every project), and is safe to re-run: it replaces its
own marked block and leaves the rest of the file untouched. The block tells
the agent to use the roadmap only through the tools (never by editing the
file), which status category to set at each event (with the default ids:
`building`, `review`, `completed`, `blocked`; `in-progress` on a roadmap with
the older four), and to check active and waiting nodes at session start.
Re-run it after an update to get the block in categories.

```bash
npx -y @roadraven/mcp@0.9.7 init
npx -y @roadraven/mcp@0.9.7 init --level project --yes   # non-interactive
```

## Full tool catalog

For the complete tool list, configuration, kill-switch, and security model,
see [`plugins/claude-code/README.md`](https://github.com/Shuffzord/RoadRaven/tree/master/plugins/claude-code).
