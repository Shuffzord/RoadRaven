---
title: Features
nav_order: 4
layout: default
---

# Features (v0.8)

The full feature list and keyboard reference. For a short overview see the
[README](https://github.com/Shuffzord/RoadRaven#readme).


- **Tree canvas** rendered with react-d3-tree, custom node cards, TB / LR layouts, fit-view, zoom, pan.
- **Layout knobs** — a popover next to the TB/LR toggle sets sibling gap, depth gap and card density (comfortable / compact), applied live and remembered per file alongside the layout orientation.
- **Custom layout** — tick "Custom layout" in the same popover to drag cards anywhere on the canvas; connectors follow. Positions are remembered per file and per orientation (TB and LR each keep their own), unticking snaps cards back to the automatic layout without forgetting them, and "Reset positions" clears them. View state only: the roadmap file and agents never see positions.
- **Collapse that sticks** — collapse a subtree with its chevron, `C`, or the right-click menu, and it stays collapsed through adds, deletes, moves and pastes. The empty-canvas menu adds Expand all, Collapse all and Collapse to depth 1 / 2. What you collapsed is remembered per file; a file you never collapsed opens fully expanded. View state only: the roadmap file never sees it.
- **Keyboard-first editing**
  - Inline rename: `F2` or double-click a node card
  - Add child / sibling: `Enter`, `Tab`, `Shift+Enter`
  - Delete with confirmation dialog for non-leaf nodes (`Del` / `Backspace`)
  - Duplicate / copy / paste node + subtree: `Ctrl+D`, `Ctrl+C`, `Ctrl+V` (context-aware vs. text inputs and any active text selection)
  - Reorder siblings: `Ctrl+↑` / `Ctrl+↓` always; the sibling-axis pair for the current layout also works (in TB that's `Ctrl+←` / `Ctrl+→`).
  - Indent / outdent: `Alt+` the child/parent-direction key — TB `Alt+↓` / `Alt+↑`, LR `Alt+→` / `Alt+←` — makes the node the last child of its previous sibling, or moves it out to right after its parent. Also on the context menu (Indent / Outdent).
  - Set status by number: `1`–`9` on a focused node set the nth status of the roadmap's list. On a roadmap with the built-in four, `1`–`4` set Not Started / In Progress / Completed / Blocked.
  - Undo / redo: `Ctrl+Z` undoes your last edit (add, delete, duplicate, paste, move, indent/outdent, rename, status, type, metadata, notes), `Ctrl+Y` or `Ctrl+Shift+Z` redoes it — up to 50 steps, focus returns to the node, and a burst of notes typing is one step. Also on the empty-canvas menu. Only your own edits: what agents and live events change is not undoable and never erases your redo, and view state (collapse, layout knobs, card positions, camera) is not history. Inside a text field or the notes editor the keys stay the field's own.
  - Arrow navigation adapts to layout: in TB, `←/→` moves siblings, `↓` enters child, `↑` returns to parent; in LR, `↑/↓` moves siblings, `→` enters child, `←` returns to parent. Holding Ctrl/Alt/Cmd with an arrow never navigates.
- **Right-click context menu** (Radix-based, all platforms) — rename, add, duplicate, move, delete, plus canvas-empty actions.
  - Change Status ▸ Edit statuses… opens a small editor: the open roadmap's status list (`statusConfig`) as pretty-printed JSON in a text area, with **Save** and **Cancel**. A roadmap without a list of its own shows the built-in four, so the shape is there to copy. Each entry is `{ "id", "label", "category", "color"? }`; the category is one of open, active, waiting or done, and the order sets keys 1 to 9. **Save** refuses with one sentence and keeps the window open when the text is not a JSON list, an entry has a key the app does not know (such as `colour` for `color`; it is named, not dropped), an id holds a `|` or a `,`, an entry lacks an id, label or (for an id other than the four built-in ones) a category, an id appears twice, no status is `open`, a status nodes use now is missing (it names the status and how many nodes), or a `color` is not `#rrggbb`, `rgb()` or `rgba()`. A valid list applies at once to Change Status, the side panel's status dropdown, the cards and keys 1 to 9, and autosave writes it; an empty list `[]` puts the roadmap back on the built-in four. Saving the list clears undo history; Save with unchanged text, Cancel and Escape change nothing.
- **Side panel editor** — click the title, click the pencil `[E]` button, or press `e` while the panel is open to enter edit mode. Editable title, status / type dropdowns (with freeform fallback), key-value metadata table, and a CodeMirror 6 markdown notes editor with `Edit | Preview | Split` toggle. A small `✓ saved` flash appears next to each field for 2s after each commit. In preview mode a copy button left of the pencil copies the node's raw notes markdown (`Copy notes`).
- **Autosave** — debounced flush after edits (1s for in-place changes like notes/status, 2s for structural changes like add/delete/rename), 30s periodic safety sweep, atomic temp+rename writes, and per-file `refMap` so `$ref` subtrees are written back to their source files. A `SaveIndicator` lives in the StatusBar; on the third consecutive save failure a `SaveFailureModal` opens with `Retry / Save As / Dismiss`.
- **File management**
  - `File` menu in the top bar: New `Ctrl+N`, Open… `Ctrl+O`, Open Recent ▸, Save `Ctrl+S`, Save As… `Ctrl+Shift+S`, Reveal in Folder, Copy Path, Copy Share Link…, Close File (`⌘` on macOS). `Ctrl+B` toggles the sidebar, `Ctrl+,` opens Preferences.
  - Document chip in the top-bar centre: file name + save-state dot, full path and linked `$ref` files in the tooltip; the OS window title mirrors the open file.
  - **Share** in the top bar, or **Copy Share Link…** in the `File` menu, makes a link that holds the open roadmap: 152 cards with their notes fit. Or share only the selected card's branch. The dialog shows the size and what each part adds. Whoever opens the link sees the roadmap read-only in their browser, with nothing installed; the same page opens a `roadmap.json` you drop on it ([a sample](https://shuffzord.github.io/RoadRaven/view/?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/gsd-roadmap.json)). See [Share links](share-links.md).
  - Preferences dialog (cog or `Ctrl+,`): theme (Edit… / Duplicate / Import / Open themes folder), reopen last file on launch, Event API port, Agent API toggle, Integrations wizard, About.
  - **Files** sidebar: recent files with a right-click menu (Open / Reveal in Folder / Remove / Clear) and an **Outline** navigator of the open roadmap — click a row to reveal the node on the canvas, arrow keys to move around it.
  - New and the samples open as untitled; you are asked where to save after the first edit, and a Discard-changes dialog guards unsaved untitled edits on New / Open / Close / quit.
- **Themes** — eight built-in (Amber is the default; Dark, Light, High Contrast, Paper, Contrast, Slate, Moss), every one gated on WCAG 2.x contrast in CI. Your own themes are JSON files in the app's `themes` folder: Preferences → Duplicate current theme… / Import theme file… / Open themes folder, hot-reloaded on save, and an in-app **theme editor** (Preferences → Theme → Edit…) that paints the canvas live with a pass / warn / fail contrast chip per colour and a one-click Suggest fix. See [`docs/design-system.md`](docs/design-system.md).
- **Live integration ready** — RPC contract has `nodeStatusUpdate`, `integrationEvent`, and `pushFileChanged` messages; plugin host comes in a later phase.

## Keeping RoadRaven up to date

Installed stable and canary builds check for a newer version about 10
seconds after launch (dev builds never check) and ask before downloading
anything. The update card that asks stays above the status bar while the
download runs, with a progress bar and a **Hide** button, and then offers
**Restart to update**; a download that fails says so on the same card.
The status bar shows the same phases as a pill ("Downloading 42%", then
"Update ready"), and Preferences › About has the status line and a
**Restart to update** button of its own. A bundle downloaded in an earlier
session is offered straight away as ready on the next launch. Every
restart button flushes unsaved work first, and an untitled roadmap with
edits gets the same Discard-changes prompt as closing the app. Turn the
launch check off with **Check for updates when RoadRaven starts** in
Preferences.

