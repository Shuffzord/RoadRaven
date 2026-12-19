# RoadRaven

A side panel that shows the roadmap open in the RoadRaven desktop app next to the agents Herdr runs: the work in progress with a progress bar per item and the agent on it, what waits for you, the checks ready for you to accept with Pass and Fail buttons, and a folded backlog you can start agents on. It is the RoadRaven pane for Claude Code, drawn with Herdr's own elements and in the colours of the theme RoadRaven is using.

![RoadRaven](preview.png)

**What you see:** a button in the tab row and one column docked on the right of the window, under the tab bar, 360 px wide (it can be dragged from 280 to 900 px). The picture shows the column dragged to 480 px beside a terminal, with Herdr's sidebar hidden. It was tried from 280 px to 520 px wide.

- The button, left of the tabs: the raven mark (16 by 14 px) and "RoadRaven", drawn as the tab bar draws Files and Changes: 28 px high, 12.5 px text, 7 px corners, Herdr's own theme colours (`selected` behind it and `foreground` text while the panel shows, `muted` text while it is hidden, `hover` under the pointer).
- A close mark, "×", at the top right of the docked column, in every state: beside the header when a roadmap is drawn, above the box when there is none.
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

- The button hides the docked column, and a second click shows it again. The close mark hides it too; the button brings it back. In a layout without the column the button only raises a Herdr notice: "RoadRaven · this layout has no RoadRaven panel (a block with the id \"roadraven\")".
- Agents. An agent's line shows its program's icon, its name, its status and how long it has been in it: `Claude Code   working · 1m 35s`. A working agent gets a small spinner in the in-progress colour, a done one "✓ done" in the completed colour, a blocked or idle one only the word. When its terminal's title says more than a folder, a second line shows it after "↳". Hovering tints the line; a click focuses that agent.
- Which agent is on which item: the terminal label `roadraven.node=<node id>` decides, unless the terminal also has `roadraven.file=<path>` naming another roadmap file: then the agent is tied to nothing. Without a label, the git branch of the agent's pane does, when exactly one unfinished item is linked to that branch and the pane's folder is the roadmap file's folder or inside it. Nothing is guessed.
- Pass and Fail mark a check and open a note field under it; pressing the same one again unmarks it. Nothing is written yet.
- Send writes the marked checks that are still ready: Pass moves the item to the roadmap's first done status, Fail to its first waiting status, and a typed note is appended to the item's notes as `**UAT failed** (2026-12-19): the reason`. Then one message is typed into one agent's terminal: it starts with `[RoadRaven pane]`, lists each decision with its note, and adds what was typed in the orchestrator field. The button names that agent: the one on the nearest item above all marked checks, else the one picked with "change", else the focused one, else the first. When that agent is asking something in its terminal (blocked), Send writes and types nothing and warns to answer there first; the marks and notes stay. If the roadmap was written but the agent could not be told, the orchestrator note stays in its field. With no agent in Herdr the button reads "Save 2 decision(s)" and only writes. A line under it then says "✓ Sent 2 decision(s) at 14:03 — Claude Code is on it".
- Run asks first: "Start an agent on …" with "Start agent: Claude Code" and "Cancel". Starting checks that the item is still open, opens a new tab named `rr-<title>` in the roadmap file's folder with the agent and a brief for that item, and labels its terminal (the new one in that tab) with `roadraven.node=<node id>` and, when the roadmap has a file, `roadraven.file=<path>`, so the agent shows under the item.
- Next flags a backlog item as the one to pick up next (`metadata.priority = "next"`); the row then shows "↑ next".
- "Show in app" selects the item in RoadRaven.
- "more" opens the item's notes as Markdown in a 180 px box that scrolls; "less" closes it.
- The panel reads the roadmap every 5 seconds while the Herdr window is visible and the column is shown, and rebuilds the list only when the roadmap or what Herdr says about its agents changed. Hidden, it sends nothing and keeps its one connection open; shown again it reads at once. The button never connects to RoadRaven, reads no file and runs no loop. A check that becomes ready raises a Herdr toast, "RoadRaven · UAT ready: …".
- When RoadRaven goes away the panel keeps the last picture, dimmed, under "Lost the connection to RoadRaven. This is the last picture.", and tries again after 5 seconds, then every 30.
- The colours follow the theme chosen in RoadRaven: the choice is read again on every read of the roadmap. A theme that cannot be read falls back to Amber.

**Built from:**

- `mods/roadraven/`: `mod.json` (`{ "place": "none" }`: the layout places the copies, Herdr does not dock one by itself), `main.js` (state, the socket to RoadRaven, the calls into Herdr), `draw.js` (one function per row), `model.js` (the rules as plain functions, no Herdr in it) with `model.d.ts`, `raven-logo.svg`, `spinner.svg`, and `themes/` with RoadRaven's eight themes (amber, contrast, dark, high-contrast, light, moss, paper, slate).
- Herdr: `View`, `div`, `svg`, `image` from `gpui-kit`; `v_flex`, `h_flex`, `Button`, `Input`, `InputState`, `TextView.markdown`, `ScrollHandle`, `Scrollbar` from `gpui-base`; `WebSocket` from `websocket`; and from `herdr`: `agents`, `terminals`, `panes`, `knownAgents`, `run`, `hc`, `exec`, `readTextFile`, `props`, `home`, `appHome`, `checking`, `window`, `settings`, `fonts`, `nextCommand`, `notify`, `layout`, `theme`.
- Commands it runs: `tab.new` (Run), `agent.focus` (a click on an agent), `layout.toggle {"id": "roadraven"}` (the button) and `layout.hide {"id": "roadraven"}` (the close mark). Through `hc`: `send` (Send) and `label` (Run).
- The network: one WebSocket to RoadRaven's Event API on this computer, `ws://127.0.0.1:<port>`, and nothing else. It sends `getRoadmap` and `getStatusConfig` to read, `revealNode` for "Show in app", and `updateNodes` and `updateNodeNotes` only when Send, Save or Next is pressed.
- Files it reads outside its own folder, all in RoadRaven's data folder (`~/AppData/Local/RoadRaven` on Windows, `~/Library/Application Support/RoadRaven` on macOS, `$XDG_CONFIG_HOME/RoadRaven` or `~/.config/RoadRaven` on Linux): `event-api.json` for the address, `settings.json` for the theme's id, `themes/<id>.json` for a theme the person made.
- Programs it runs: on Linux only, `sh -c 'printf %s "$XDG_CONFIG_HOME"'` to find that folder. On Run, the agent itself.
- Two copies of the mod sit in the layout, told apart by the prop `role`: `"toggle"` is the button, `"panel"` the docked column with the close mark. Without a role (a pane, a tab) it is the column without a close mark. Each copy reads its own props with `props()`; `role` is read in `init`.
- Props: `role`, `dataDir` (another data folder), `theme` (`follow-app`, the default, or a theme id), `agent` (the agent Run starts, as an argv array; default the first installed one Herdr knows), `debug` (a footer with the width and the redraw time). Only `role` is sure to be read when Herdr starts: see Watch out.
- `roadraven.<command>` for keys.json: `toggle-backlog`, `pass-<id>`, `fail-<id>`, `more-<id>`, `send`, `target`, `run-<id>`, `start-<id>`, `cancel`, `next-<id>`, `goto-<id>`, `retry`.
- It needs the RoadRaven desktop app, 0.9.3 or newer, running with a roadmap open.

**Add to the window** (the steps for the agent that installs it):

1. Tell the person what the panel does outside its own folder: one WebSocket to RoadRaven on this computer, reading RoadRaven's data folder, typing into an agent's terminal on Send, starting an agent on Run, and on Linux running `sh` at every read of RoadRaven's data folder, every 5 seconds while the panel shows (all listed above).
2. Copy `mods/roadraven/` into Herdr's `mods/` under the same name. If `mods/roadraven/` is already this panel, replace its files and make no second folder: it is the same mod, so Herdr's rule of renaming on a taken name does not apply here. Leave `gpui-kit.d.ts` and `jsconfig.json` in it; Herdr writes those.
3. `herdr-app status` names the shown layout. If it is one of Herdr's own (`main`, `terminals`, `win98`), clone it once: `herdr-app do layout.clone '{"name": "<shown>", "as": "<shown>-roadraven"}'` (Herdr switches to the clone). If that clone already exists, switch to it with `layout.switch {"name": "<shown>-roadraven"}` instead. A personal layout is edited as it is.
4. Add the panel node, or reuse it when a node with the id `roadraven` is already there. It is the last child of the row that holds the block showing the active tab (`"content": { "tab": "active", … }`; in a clone of `main` that row is `sheet`), outside any stack:

   ```json
   { "id": "roadraven", "type": "block", "content": { "mod": "roadraven", "props": { "role": "panel" } }, "size": { "px": 360 }, "min": 280, "max": 900 }
   ```

5. Add the button node, or reuse it when `roadraven-toggle` is already there, beside the tab bar (the block whose mod is `sheet-tabs` or `tabs`): put both in a new row with the id `roadraven-tabs-row` that takes the tab bar's `size`; the tab bar gets `"size": { "weight": 1 }` and keeps its other fields. On Windows and Linux (the root has `"titlebar": "none"`) the button goes before the tab bar, because the tab bar draws the window buttons at its right end; on macOS after it (not tried).

   ```json
   { "id": "roadraven-toggle", "type": "block", "content": { "mod": "roadraven", "props": { "role": "toggle" } }, "size": { "px": 118 } }
   ```

6. Never two of either node; every other node stays as it is.
7. `herdr-app check` on the installed `mods/roadraven` passes, and `herdr-app status` lists no errors. Then tell the person what they see: the RoadRaven button left of the tabs and, with RoadRaven closed, the column saying "RoadRaven · RoadRaven isn't running. Start the app and the pane reconnects on its own." When a clone was made, also tell them the window now shows the layout `<shown>-roadraven`, and that `layout.switch {"name": "<shown>"}` goes back to Herdr's own.

A layout with no tab bar: leave the button out; the close mark hides the column and `herdr-app do layout.show '{"id": "roadraven"}'` shows it again. A layout with no block showing the active tab: ask the person where the column should go (not tried).

**Take it out:** close any pane or tab that shows the panel first (with one still open, `herdr-app status` reports an error for the missing folder until it is closed); remove the two nodes; put the tab bar back in place of the row `roadraven-tabs-row`, with that row's `size`; delete `mods/roadraven/`. When a clone was made only for this, switch back with `layout.switch {"name": "<shown>"}` and delete `layouts/<shown>-roadraven.json`.

**Watch out:**

- Where it shows. Herdr 0.1.21 never docks a mod into its own layouts (`main`, `terminals`, `win98`); they are read-only and replaced on every start. Docking by `mod.json` (`"place": "right"`) puts a copy at the end of the layout root, beside the tab bar, and leaves the window buttons in the middle of the title row. So `mod.json` says `"none"` and the two nodes above are added to a personal layout by hand.
- The button placed after the tab bar pushes the window buttons inward on Windows; before it they stay at the far right.
- `init(props, cx)` gets no props in Herdr 0.1.21: read them with `props()`. In `init` and in `render` it answers for the copy that calls it. Read in the panel's background loop right after Herdr starts, it did not give the panel's `dataDir` (seen three times; the panel then read the default data folder); after the mod was reloaded with the window open it did. `theme` is read in the same loop (not tried). A fresh build should keep the props it reads in `init` and use that copy.
- Herdr keeps a hidden column's copy running and its timers firing, but does not draw it: the panel checks `layout()` for its node's `hidden` (an ancestor's counts too) before each read, and drawing again wakes it.
- Opened another way, as a pane (`pane.split` with `"mod": "roadraven"`), it is the column without a close mark: the pane closes as Herdr's own do. As a tab (`tab.new` with `"mod": "roadraven"`): not tried with this build.
- The folder must be called `roadraven`: the mark, the spinner and the themes are read from `mods/roadraven/`.
- Herdr throws when a click handler is attached inside a virtual list's row, so the list is a plain scrolling column.
- RoadRaven never pushes, so the panel polls; and every closed socket raises a grey "disconnected" notice in RoadRaven, so keep one socket open instead of one per read. Send the hello without a version: a version other than the app's raises a red notice.
- A hidden or minimised Herdr window asks nothing, so a panel opened there stays on "Connecting to RoadRaven…" until the window shows.
- `init()` also runs during `herdr-app check`: return on `checking()` before opening the socket or starting a loop.
- `run("tab.new", …)` does not say which terminal it made. The panel compares `terminals()` before and after, for up to 10 seconds, and labels the new one that sits in the tab it asked for.
- Text fields are made when Pass or Fail is pressed and kept on the panel; one made while drawing loses what was typed.
- Send types into a terminal. It only ever picks from the agents Herdr lists, never a plain shell, and it types nothing before the button is pressed. Roadmap titles go into that message as quoted data.
- A status is drawn in the theme's colour for its category (open, active, waiting, done); a colour set on the status itself is not used.
- Limits: twelve backlog rows, a 180 px notes box.
- Built and tried on Windows. macOS and Linux are written for and not tried.
- `text-<field>=<value>` and `show-<row>` are helper commands for taking screenshots without a keyboard.

**Done when:**

1. `herdr-app check` on `mods/roadraven` passes, and `herdr-app status` lists no errors.
2. The RoadRaven button is left of the tabs and looks selected; a click hides the column, another shows it again.
3. The close mark hides the column; the button brings it back.
4. With RoadRaven closed the panel says "RoadRaven isn't running. Start the app and the pane reconnects on its own."; after RoadRaven starts with a roadmap open, the panel fills on its own, or at once on Retry.
5. The counts in the header match the roadmap, and "Show in app" selects the same item in RoadRaven.
6. Changing the theme in RoadRaven changes the panel's colours within 5 seconds.
7. One check passed and one failed with a reason, then Save: in RoadRaven the first is in a done status, the second in a waiting status with the reason at the end of its notes.
8. With an agent running in Herdr the button reads "Send … to" that agent, and after pressing it a message that starts with `[RoadRaven pane]` is in the agent's terminal.
9. Next puts "↑ next" on a backlog row. Run, then "Start agent", opens a tab named `rr-…` and the agent's line appears under that item.
10. Narrower than 420 px, "Show in app" is only "↗".
