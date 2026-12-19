# RoadRaven

A side panel that shows the roadmap open in the RoadRaven desktop app next to the agents Herdr runs: the work in progress with a progress bar per item and the agent on it, what waits for you, the checks ready for you to accept with Pass and Fail buttons, and a folded backlog you can start agents on. It is the RoadRaven pane for Claude Code, drawn with Herdr's own elements and in the colours of the theme RoadRaven is using.

![RoadRaven](preview.png)

**What you see:** one column. `mod.json` asks for the right side at 360 px; the picture shows it at 480 px beside a terminal. It was tried from 280 px to 520 px wide.

- The frame: the RoadRaven theme's panel colour as background (Amber: `#14110e`), a 1 px border (`#6b4a24`), 6 px corners, 13 px text. Under a monospace theme such as Amber the text is in Herdr's terminal font, else the first of JetBrains Mono, Cascadia Mono, Consolas, Menlo, DejaVu Sans Mono, Courier New that the machine has. Under the other themes it is Herdr's own face.
- The header, which does not scroll: the raven mark (30 by 26 px, in the accent colour, `#ffa83d`), "RoadRaven" in accent and semibold, then the roadmap's title. Below it one line in the quiet colour (`#a48864`): `6 active · 1 awaiting UAT · 2 UAT · 6 backlog · Amber`.
- The list, which scrolls. Each section starts with a pill (accent background, dark text, semibold) and a count.
  - ACTIVE WORK: every item in an active status that is not a UAT check. A `●` in the in-progress colour, the title, and "↗ Show in app" at the right (only "↗" when the panel is narrower than 420 px). An item with children gets a bar, 96 by 6 px, filled in the completed colour (`#a8c775`), with ` 50%  3/6` beside it. Then the agent on it, or "no agent", or "◆ awaiting UAT · 2 check(s)" when only UAT checks are left under it.
  - AGENTS WITHOUT A NODE: the agents Herdr runs that are on no item shown. Drawn only when there are any.
  - WAITING FOR YOU: items in a waiting status, with a `◼` in the blocked colour (`#e87f4e`) and the status's name, then "+ 2 UAT check(s) below". Drawn only when something waits.
  - UAT: the checks ready for you (items of type `uat` in an active status). A `◆`, the title, the first line of its notes with "more" when there is more, and two buttons, "✓ Pass" and "✗ Fail", 28 px high with a 1 px border in the completed and the blocked colour; a pressed one is filled. Under them come the checks that failed and wait for a fix ("✗ … · failed, waiting for a fix", and "✗ failed (2026-12-19): the reason"), then "2 not ready yet", the field "Note for the orchestrator (optional)" and the wide accent button "Send 2 decision(s) to Claude Code", with "change" beside it when Herdr runs more than one agent.
  - BACKLOG: folded, with "[show]". Unfolded it lists at most twelve open items, each with `○`, the title, "Run", "Next" and "Show in app", then "+3 more".
- When there is no roadmap to draw, a bordered box with one sentence and a Retry button: "RoadRaven · Connecting to RoadRaven…", "RoadRaven · RoadRaven isn't running. Start the app and the pane reconnects on its own.", "RoadRaven · Open a roadmap in RoadRaven." or "RoadRaven · Can't reach RoadRaven".

**How it behaves:**

- Agents. An agent's line shows its program's icon, its name, its status and how long it has been in it: `Claude Code   working · 1m 35s`. A working agent gets a small spinner in the in-progress colour, a done one "✓ done" in the completed colour, a blocked or idle one only the word. When its terminal's title says more than a folder, a second line shows it after "↳". Hovering tints the line; a click focuses that agent.
- Which agent is on which item: the terminal label `roadraven.node=<node id>` decides. Without a label, the git branch of the agent's pane does, when exactly one unfinished item is linked to that branch. Nothing is guessed.
- Pass and Fail mark a check and open a note field under it; pressing the same one again unmarks it. Nothing is written yet.
- Send writes the marked checks that are still ready: Pass moves the item to the roadmap's first done status, Fail to its first waiting status, and a typed note is appended to the item's notes as `**UAT failed** (2026-12-19): the reason`. Then one message is typed into one agent's terminal: it starts with `[RoadRaven pane]`, lists each decision with its note, and adds what was typed in the orchestrator field. The button names that agent: the one on the nearest item above all marked checks, else the one picked with "change", else the focused one, else the first. With no agent in Herdr the button reads "Save 2 decision(s)" and only writes. A line under it then says "✓ Sent 2 decision(s) at 14:03 — Claude Code is on it".
- Run asks first: "Start an agent on …" with "Start agent: Claude Code" and "Cancel". Starting checks that the item is still open, opens a new tab named `rr-<title>` in the roadmap file's folder with the agent and a brief for that item, and labels its terminal so the agent shows under the item.
- Next flags a backlog item as the one to pick up next (`metadata.priority = "next"`); the row then shows "↑ next".
- "Show in app" selects the item in RoadRaven.
- "more" opens the item's notes as Markdown in a 180 px box that scrolls; "less" closes it.
- The panel reads the roadmap every 5 seconds while the Herdr window is visible, and rebuilds the list only when the roadmap or what Herdr says about its agents changed. A check that becomes ready raises a Herdr toast, "RoadRaven · UAT ready: …".
- When RoadRaven goes away the panel keeps the last picture, dimmed, under "Lost the connection to RoadRaven. This is the last picture.", and tries again after 5 seconds, then every 30.
- The colours follow the theme chosen in RoadRaven: the choice is read again on every read of the roadmap. A theme that cannot be read falls back to Amber.

**Built from:**

- `mods/roadraven/`: `mod.json` (`{ "place": "right", "size": 360 }`), `main.js` (state, the socket to RoadRaven, the calls into Herdr), `draw.js` (one function per row), `model.js` (the rules as plain functions, no Herdr in it) with `model.d.ts`, `raven-logo.svg`, `spinner.svg`, and `themes/` with RoadRaven's eight themes (amber, contrast, dark, high-contrast, light, moss, paper, slate).
- Herdr: `View`, `div`, `svg`, `image` from `gpui-kit`; `v_flex`, `h_flex`, `Button`, `Input`, `InputState`, `TextView.markdown`, `ScrollHandle`, `Scrollbar` from `gpui-base`; `WebSocket` from `websocket`; and from `herdr`: `agents`, `terminals`, `panes`, `knownAgents`, `run`, `hc`, `exec`, `readTextFile`, `props`, `home`, `appHome`, `checking`, `window`, `settings`, `fonts`, `nextCommand`, `notify`.
- Commands it runs: `tab.new` (Run) and `agent.focus` (a click on an agent). Through `hc`: `send` (Send) and `label` (Run).
- The network: one WebSocket to RoadRaven's Event API on this computer, `ws://127.0.0.1:<port>`, and nothing else. It sends `getRoadmap` and `getStatusConfig` to read, `revealNode` for "Show in app", and `updateNodes` and `updateNodeNotes` only when Send, Save or Next is pressed.
- Files it reads outside its own folder, all in RoadRaven's data folder (`~/AppData/Local/RoadRaven` on Windows, `~/Library/Application Support/RoadRaven` on macOS, `$XDG_CONFIG_HOME/RoadRaven` or `~/.config/RoadRaven` on Linux): `event-api.json` for the address, `settings.json` for the theme's id, `themes/<id>.json` for a theme the person made.
- Programs it runs: on Linux only, `sh -c 'printf %s "$XDG_CONFIG_HOME"'` to find that folder. On Run, the agent itself.
- Props: `dataDir` (another data folder), `theme` (`follow-app`, the default, or a theme id), `agent` (the agent Run starts, as an argv array; default the first installed one Herdr knows), `debug` (a footer with the width and the redraw time).
- `roadraven.<command>` for keys.json: `toggle-backlog`, `pass-<id>`, `fail-<id>`, `more-<id>`, `send`, `target`, `run-<id>`, `start-<id>`, `cancel`, `next-<id>`, `goto-<id>`, `retry`.
- It needs the RoadRaven desktop app, 0.9.3 or newer, running with a roadmap open.

**Watch out:**

- Where it shows. Herdr 0.1.21 docks the panel by itself only into a personal layout: after `layout.clone {"name": "main", "as": "my-layout"}` it appeared on the right, 360 px wide, in every space and tab. While Herdr's own layout is shown, nothing appears; open it beside a terminal with `pane.split {"direction": "right", "mod": "roadraven"}`, as a tab with `tab.new {"mod": "roadraven"}`, or over the window with `mod.open {"name": "roadraven"}`.
- The folder must be called `roadraven`: the mark, the spinner and the themes are read from `mods/roadraven/`.
- Herdr throws when a click handler is attached inside a virtual list's row, so the list is a plain scrolling column.
- RoadRaven never pushes, so the panel polls; and every closed socket raises a grey "disconnected" notice in RoadRaven, so keep one socket open instead of one per read. Send the hello without a version: a version other than the app's raises a red notice.
- A hidden or minimised Herdr window asks nothing, so a panel opened there stays on "Connecting to RoadRaven…" until the window shows.
- `init()` also runs during `herdr-app check`: return on `checking()` before opening the socket or starting a loop.
- `run("tab.new", …)` does not say which terminal it made. The panel compares `terminals()` before and after, for up to 10 seconds, and labels the new one.
- Text fields are made when Pass or Fail is pressed and kept on the panel; one made while drawing loses what was typed.
- Send types into a terminal. It only ever picks from the agents Herdr lists, never a plain shell, and it types nothing before the button is pressed. Roadmap titles go into that message as quoted data.
- A status is drawn in the theme's colour for its category (open, active, waiting, done); a colour set on the status itself is not used.
- Limits: twelve backlog rows, a 180 px notes box, 640 px high when opened as an overlay with `mod.open`.
- Built and tried on Windows. macOS and Linux are written for and not tried.
- `text-<field>=<value>` and `show-<row>` are helper commands for taking screenshots without a keyboard.

**Done when:**

1. `herdr-app check` on `mods/roadraven` passes.
2. With RoadRaven closed the panel says "RoadRaven isn't running. Start the app and the pane reconnects on its own."; after RoadRaven starts with a roadmap open, the panel fills on its own, or at once on Retry.
3. The counts in the header match the roadmap, and "Show in app" selects the same item in RoadRaven.
4. Changing the theme in RoadRaven changes the panel's colours within 5 seconds.
5. One check passed and one failed with a reason, then Save: in RoadRaven the first is in a done status, the second in a waiting status with the reason at the end of its notes.
6. With an agent running in Herdr the button reads "Send … to" that agent, and after pressing it a message that starts with `[RoadRaven pane]` is in the agent's terminal.
7. Next puts "↑ next" on a backlog row. Run, then "Start agent", opens a tab named `rr-…` and the agent's line appears under that item.
8. Narrower than 420 px, "Show in app" is only "↗".
