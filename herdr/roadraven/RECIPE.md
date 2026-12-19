# RoadRaven

Herdr's own window with a RoadRaven button in the tab row, left of the tabs, and the RoadRaven panel docked on the right: the roadmap open in the RoadRaven desktop app, the agents Herdr runs, the checks waiting for your Pass or Fail, and a backlog you can start agents on.

![RoadRaven](preview.png)

**What you see:** Herdr's `main` layout, left to right, with two additions. Everything else is Herdr's own and unchanged. The picture shows the sidebar hidden and the panel dragged to 480 px.

- Sidebar, `sidebar` (Herdr's): 268 px wide (44 to 480), the top bar 46 px high, the spaces and agents lists, a 32 px footer.
- Work area, `work` (Herdr's), top to bottom:
  - Tab row, `roadraven-tabs-row` (new), 46 px high, the height of Herdr's tab bar. The RoadRaven button comes first, 118 px wide. The tab bar, `tabs` (Herdr's), fills the rest of the row.
  - `work-body` (Herdr's): the sheet with the active tab's terminal panes, `main`, which takes the free width. Herdr's own Files and Changes column, `panel`, is in the layout but hidden, 368 px, as Herdr ships it. Two 8 px margins and an 8 px bottom strip are Herdr's.
  - Docked on the right of the sheet, `roadraven` (new): the RoadRaven panel, 360 px wide (drag it from 280 to 900 px), with a "×" at its top right.

**The button and the panel** are the mod `roadraven`, in `mods/roadraven/`. The button is drawn as Herdr's tab bar draws Files and Changes: selected while the panel shows, muted while it is hidden. A click on it hides the panel and a second click shows it; the "×" hides it too. The panel shows:

- The open roadmap's title and a count line, in the colours of the theme RoadRaven uses.
- ACTIVE WORK with a progress bar and the agent on each item, AGENTS WITHOUT A NODE, WAITING FOR YOU, and a folded BACKLOG.
- The checks ready for you with Pass and Fail buttons; Send writes the decisions into the roadmap and types one message into an agent's terminal. When that agent is asking something, Send does nothing and warns; if the agent could not be told, the orchestrator note stays in its field.
- Run on a backlog item (after you confirm) starts an agent in a new tab; Next flags an item; "Show in app" selects it in RoadRaven.
- With RoadRaven closed: "RoadRaven · RoadRaven isn't running. Start the app and the pane reconnects on its own."

Its full brief, with every state and behaviour, is the `RECIPE.md` of the mod entry: https://github.com/Shuffzord/RoadRaven/tree/master/herdr/roadraven-mod

**Built from:**

- `layouts/roadraven.json`: Herdr's `main` as herdr-app 0.1.21 ships it, plus two changes. Node tree (id, type, size):
  - `root` row; `sidebar` column 268 px, holding `sidebar-top` block 46 px, `sidebar-lists` column (`spaces`, `agents`: blocks, weight 1) and `sidebar-footer` block 32 px.
  - `work` column: `roadraven-tabs-row` row 46 px (new) with `roadraven-toggle` block 118 px (new) and `tabs` block, weight 1 (its size was 46 px); `work-body` row with `sheet-left-margin` 8 px (hidden), `sheet` row, `sheet-right-margin` 8 px; `work-bottom` row 8 px.
  - `sheet` row: `main` block (the active tab), `panel` column 368 px (hidden; Herdr's Files and Changes) and `roadraven` block 360 px, min 280, max 900 (new, last child).
- Herdr's shipped mods, unchanged: `sheet-side` (the sidebar), `sheet-tabs` (the tab bar), `sheet-pane` (pane headers), `files` and `changes` (the hidden column).
- The two new nodes use the mod `roadraven` and are told apart by the prop `role`: `roadraven-toggle` has `"role": "toggle"` (the button) and `roadraven` has `"role": "panel"` (the column with the close mark).
- Commands: the button runs `layout.toggle {"id": "roadraven"}`; the close mark runs `layout.hide {"id": "roadraven"}`.
- What the mod does outside its own folder (tell the person before adding):
  - One WebSocket to RoadRaven's Event API on this computer, `ws://127.0.0.1:<port>`, and nothing else on the network. It reads the roadmap, and writes only when Send, Save or Next is pressed.
  - It reads `event-api.json`, `settings.json` and `themes/<id>.json` in RoadRaven's data folder (`~/AppData/Local/RoadRaven` on Windows, `~/Library/Application Support/RoadRaven` on macOS, `$XDG_CONFIG_HOME/RoadRaven` or `~/.config/RoadRaven` on Linux).
  - On Linux it runs `sh` at every read of that folder, every 5 seconds while the panel shows, to find it.
  - On Send it types one message into an agent's terminal; on Run it starts an agent in a new tab.

**Watch out:**

- The file is a frozen copy of Herdr's `main` as herdr-app 0.1.21 ships it, so later changes to Herdr's own window do not reach it. A person who wants Herdr's current window with only the button and the panel added uses the mod entry instead.
- When `mods/roadraven/` already holds this panel, replace its files instead of renaming: it is the same mod, and the folder must be called `roadraven`.
- On macOS the button belongs after the tab bar, not before it (not tried). This was built and tried on Windows only.
- It needs the RoadRaven desktop app, 0.9.3 or newer, running with a roadmap open.
- Going back: `layout.switch {"name": "main"}`. Taking it out: switch back, then delete `layouts/roadraven.json` and `mods/roadraven/`.

**Done when:**

- `herdr-app check` on `mods/roadraven` passes.
- `herdr-app status` names the layout `roadraven` and lists no errors.
- The RoadRaven button is left of the tabs and looks selected; the panel is a column on the right.
- A click on the button hides the column and another click shows it.
- With RoadRaven closed the column says "RoadRaven · RoadRaven isn't running. Start the app and the pane reconnects on its own."
