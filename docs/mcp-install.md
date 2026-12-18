---
title: MCP Install Guide
nav_order: 8
layout: default
---

# Connect an MCP host to RoadRaven

> **Requires Node.js >= 24** for every install path below that runs `npx -y
> @roadraven/mcp` (the package ships as a published npm binary, `roadraven-mcp`).
> The RoadRaven desktop app must also be running — every tool call talks to it
> over the local Event API (`127.0.0.1`); with the app closed, tools return
> `app_not_running`.
>
> Every command below pins the exact version, `0.9.3`. Pin the version
> that matches your installed app: the app warns when the server's major.minor
> differs from its own (see [Version mismatch](#version-mismatch)).

Pick the section for your MCP host below. If you'd rather skip all of this,
use the built-in Setup Wizard instead — see the main
[README](https://github.com/Shuffzord/RoadRaven#connect-an-mcp-host): launch
RoadRaven, it detects Claude Code and OpenCode, and registers both with one
click, no commands needed. If the RoadRaven Claude Code plugin below is
already installed, the wizard defers to it for Claude Code rather than
registering a second server.

## Claude Code

**Plugin (recommended once published).** From inside Claude Code:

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
claude mcp add -s user roadraven -- npx -y @roadraven/mcp@0.9.3
```

**Raw config.** Add this to `~/.claude.json` (or a project's `.mcp.json`) by hand:

```json
{
  "mcpServers": {
    "roadraven": {
      "command": "npx",
      "args": ["-y", "@roadraven/mcp@0.9.3"]
    }
  }
}
```

## OpenCode

**CLI (interactive).**

```bash
opencode mcp add roadraven
```

Follow the prompts and give it the command `npx -y @roadraven/mcp@0.9.3`.

**Raw config.** OpenCode uses the `mcp` key (not `mcpServers`) and a `command`
array (not a `command` / `args` split). Add this to
`~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "roadraven": {
      "type": "local",
      "command": ["npx", "-y", "@roadraven/mcp@0.9.3"],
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
  "args": ["-y", "@roadraven/mcp@0.9.3"]
}
```

Consult your host's docs for where that block goes — most read a
`mcpServers` map keyed by server name (`roadraven` is a good default), the
same shape as the Claude Code raw config above.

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
npx -y @roadraven/mcp@0.9.3 init
npx -y @roadraven/mcp@0.9.3 init --level project --yes   # non-interactive
```

## Full tool catalog

For the complete tool list, configuration, kill-switch, and security model,
see [`plugins/claude-code/README.md`](https://github.com/Shuffzord/RoadRaven/tree/master/plugins/claude-code).
