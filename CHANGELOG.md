# Changelog

All notable changes to RoadRaven are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- **Plan readers: checked against each tool's current release, and fixed.**
  Each reader was compared with its tool's current release, installed and
  run: spec-kit (specify-cli 1.5.1), GSD Core 1.26.0, BMad Method 7.3.0, Task
  Master 0.43.1 and Backlog.md 2.1.1. What was wrong:
  - **BMAD:** the reader read the files of BMad 6. In a BMad 7 project,
    tickets that were only a row in `tickets.toml`, bugs, spikes and
    initiatives were missing, and a story with a result file showed twice.
  - **GSD:** workstreams were not read, so a project that plans in them
    showed nothing, and a phase was called done on a tick in the roadmap. GSD
    Core goes by the files: a summary file finishes a plan, and a passed
    verification report completes a phase.
  - **spec-kit:** a feature folder outside `specs/` that
    `.specify/feature.json` names was read as a plain checklist, and `__` was
    dropped from titles, so `__init__.py` showed as `init.py`.
  - **Task Master:** the empty file Task Master creates before its first
    task was reported as having no task list, and a project that keeps its
    tasks in Task Master's hosted service got "No plan tasks found" with no
    reason.
  - **Backlog.md:** the finished status was told by its name, where
    Backlog.md takes the last entry of `statuses`. A stray file in a task
    folder became a card, and the cards were not in the order of
    `backlog task list`.

  What each reader reads, and what it does not:
  [Plan readers](docs/plan-readers.md).

### Changed

- **BMad 6 projects are no longer read.** A project whose plan is still in
  `sprint-status.yaml`, `epics.md` and story files shows no BMAD cards, and
  the command says once that `bmad migrate` converts the plan.
- **The sample plans are made with the tools.** The five tools' samples in
  `samples/fixtures/plans` were made again with the releases named above, and
  each tool accepts its sample. Files that a tool has an AI agent write were
  written after the tool's templates. The samples were written by hand
  before. The pictures in the docs show the new samples.
- Plan files are searched 12 folders deep (was 8): a BMad 7 program keeps its
  tickets seven folders under the project's own.
- GSD phases have two new statuses: **Executed**, when every plan is finished
  and no verification report has passed, and **Needs review**, when the report
  asks for a person. "Human needed" and "Gaps found" are gone.

## [0.9.7] - 2027-01-01

### Added

- **Share a roadmap as a link.** **Share** in the top bar makes a link that
  holds the open roadmap. Whoever opens it sees the roadmap read-only in their
  browser, with nothing installed: pan, zoom, fold, open a card and read its
  notes. Nothing is uploaded, and anyone who has the link can read it. You
  choose whether notes, checks, branch and pull request links and other tool
  data go in, and see how much each adds. The links are short: a plan of 15 cards takes about 450 characters, and
  152 cards with notes fit. With a card selected you can share only its branch.
  For a roadmap that is too big for a link, the dialog saves a file to send: the
  page that opens the links also opens a `roadmap.json` dropped on it, or one at
  a public address. ([Share links](docs/share-links.md))
- **A sample that leads you through checks.** **Node Checks** on the Welcome
  screen shows a refusal, the question before a command runs, a proof, a proof
  that is out of date and a protected file that changed. It needs only git.
- **The live demo has a scene with a check**: a task is called done, refused,
  fixed and proven. At its end, a button opens the finished roadmap as a share
  link.
- **The two skills for OpenCode.** The Setup Wizard now installs `orchestrate`
  and `work-node` for OpenCode too, and the app keeps them current. It leaves a
  skill alone that you edited, or your own skill of the same name. If OpenCode
  is connected already, open the wizard with ⚙ and install again.

### Changed

- The `orchestrate` skill lets the agent that plans the work decide which
  phases get a check, and what you say about checks goes first. It said that
  every phase of a git project gets one.
- `checkNode` on a node without a check says that done is accepted on the
  agent's word and how to add a check. It told the agent to add one.

### Fixed

- **Browser mode leaves no git behind when it stops.** To show whether a check
  still holds, RoadRaven asks git. It could stop while git was at work in your
  project folder, and for that moment Windows would not let you delete the
  folder. It now waits for git, two seconds at most.
- **Check results of one roadmap no longer show on the next one** for a moment
  after you open it, nor the old result on a check that was just replaced.
- **Code in notes has a fixed-width font.** Where the font it named is not
  installed, it showed in a serif one.
- **The raven's idle effect plays on sharp screens.** It failed there, unseen,
  each time.
- **The Setup Wizard connects OpenCode when there is an `opencode.jsonc`.**
  OpenCode creates that file on its first run, and the wizard then refused. It
  now writes `opencode.json` next to it; OpenCode reads both. A `roadraven`
  entry of your own in the `.jsonc` wins, and the wizard says so.
- **The side panel writes a file name as it is** when the reason for a failed
  check starts with one. It showed `Basket.test.mjs` for `basket.test.mjs`.

## [0.9.6] - 2027-01-01

### Security

- **The desktop app's agent connection refuses web pages.** The app's local
  WebSocket for agents accepted any client on the computer, a page open in the
  browser included. A handshake that carries an `Origin` header is now refused
  with 403. Agents and the MCP server are not affected: their clients send
  none. Browser mode already had this check and a token.

### Added

- **Checks: a node is done when it is proven, not when an agent says so.**
  A node can carry a check: a command that must succeed, files that must or
  must not change, a branch the commit must be on, or a linked pull request
  that is merged or has passed its checks. RoadRaven runs it on the current
  commit and refuses an agent's move to done, by any tool, until it passes
  (`proof_required`). A check on a phase also guards the tasks under it, and
  once work has started no agent can change it (`check_locked`). The card
  shows the commit it was proven at and warns when that proof is out of date.
  You can always overrule; the card then says "Accepted by you". Works in the
  desktop app and in browser mode. New tool: `checkNode`. Roadmaps without
  checks work as before.
- **Nothing runs before you allow it.** RoadRaven asks once for each exact
  command, folder and project, in its own window. No agent can ask or answer
  that question. The rules and the limits are in
  [docs/node-proof.md](docs/node-proof.md).
- **A protected test that turns out wrong goes back to the orchestrator.** When
  a protected test changes after work has started, or after the phase it proved
  was done, the agent that planned the work decides and gives a reason. The
  tests must still pass, and the card says "Tests corrected by an agent".
- **RoadRaven for the Mac.** The desktop app runs on macOS 14 and newer, on
  Apple Silicon and Intel. Install it with the line Linux uses:
  `curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.sh | sh`.
  It updates itself like on Windows and Linux. RoadRaven has no paid Apple
  developer account, so a download with a browser needs one extra step; the
  README says which.

### Fixed

- **Closing the window no longer throws away unsaved work after 3 seconds.**
  With a new roadmap that had no file yet, the app asked "Save changes to this
  roadmap?" and closed by itself while you were still choosing. It now waits
  for your answer. Since 0.8.2, on all systems.
- **No save dialog on top of that question.** An unsaved new roadmap asks for
  a file every 30 seconds; it now waits while the question is open.
- **Linux: starting RoadRaven while it is running shows the running window.**
  It opened a Chromium browser window with a search page.
- **Save As says when the file could not be written**, for example in a folder
  without write permission. It closed without a word.
- **Windows: RoadRaven pinned to the taskbar starts again.** A pin made from
  the running window could point to a program that closed without opening the
  app. Replace such a pin once: unpin it, open RoadRaven from the Start menu
  and pin the running window.
- **The raven in the background no longer disappears.**

### Changed

- The `orchestrate` skill writes acceptance tests before each phase and gives
  the phase a check; `work-node` reports a wrong test instead of editing it.
- **The app runs on Electrobun 2.0.8** (was 2.0.1). The Linux download grows
  from 179 MB to 209 MB, and the first update after this one is a full
  download, not a small patch.
- **A release is one command**, `bun run release X.Y.Z`, with a rehearsal that
  publishes nothing ([docs/releasing.md](docs/releasing.md)).

## [0.9.5] - 2026-12-31

### Added

- **Browser mode: RoadRaven with one command, no desktop app.**
  `npx @roadraven/mcp` now runs RoadRaven itself when no desktop app is
  running, on macOS, Windows and Linux. The MCP server holds the roadmap,
  saves it with the desktop app's own checks and autosave, and shows the same
  canvas in a browser tab at `http://127.0.0.1:47921`. All 22 tools answer
  with no tab open, so it also runs in cloud and CI sessions. Register it with
  `claude mcp add roadraven -- npx -y @roadraven/mcp`, or run
  `npx -y @roadraven/mcp` in a terminal to start it by hand (`--no-open`,
  `--port <n>`). With the desktop app running, nothing changes: the server
  connects to the app as before.
- **Plan readers: see another tool's plan as a live tree.** In a folder with
  plan files from spec-kit, GSD, BMAD, Task Master, Backlog.md or markdown
  checklists, `npx -y @roadraven/mcp serve` shows them as a roadmap that
  follows the files; `npx @roadraven/mcp plans` keeps that view up to date for
  the desktop app. The plan files are only read. The view is
  `.roadraven/plans.roadmap.json`: an edit made to it is undone, agents'
  edits are refused with the name of the plan file to change, and the app
  keeps no backup of it. A file that cannot be read keeps its cards only
  while RoadRaven keeps running; after a restart it is left out and named.
  GSD Core workstreams and the tasks in its nested `plans/PLAN-NN.md` files
  are not read yet. Details: [docs/plan-readers.md](docs/plan-readers.md).
- **What browser mode permits.** Agents may open and save roadmaps inside the
  folder the server was started in (`ROADRAVEN_WORKSPACE` to change it);
  symlinks that lead out of it are refused. `saveFileAs` writes to the
  agent's path, which must end in `.json` and may not replace a file that is
  not a roadmap. A new roadmap has no file until `saveFileAs`: `saveFile` on
  it answers `save_error`, and a server that stops with unsaved edits writes
  them to `roadmap-recovered-<time>.json` in that folder. It shows one
  roadmap at a time for the whole machine: a second agent session joins the
  first one's roadmap and folder.
- **The local server is closed to everything but you.** It listens on
  `127.0.0.1` only, answers only to its own address (so a web page that
  points a domain at your machine is refused), refuses WebSockets from other
  sites, and needs a secret token for the tab and for the agent connection.
  The token is in `browser-token` and in the `url` of `event-api.json`, both
  readable by you only; a producer of your own must connect to that `url` as
  written.
- **Edits from the tab and from agents meet in one document.** Open several
  tabs or none. An edit you make while an agent writes is merged node by
  node; a status one side removed from the list stays when the other side
  still uses it. A tab that was offline when the server came back with
  another roadmap keeps your unsent edits and asks before replacing them.
- **A tab does not throw away work without asking.** New, Close File and
  Open in a tab ask first when the roadmap is an agent's unsaved, untitled
  one, in a tab that was open all along and in one that just connected.
  Save As from a tab that is offline waits until the server has your latest
  edit, instead of saving an older copy. An edit the server refuses stays in
  the tab with one notice saying why, and is not sent again until something
  changes. Undo skips a step that needs a status the roadmap no longer has,
  and says so.
- **A request that had to wait looks again before it replaces a roadmap.**
  New, Close File and Open from a tab wait while another tab's Save As
  dialog is open. If an agent or a tab writes to the roadmap in that time,
  an untitled one stays open and the tab asks again, and a file's new edits
  are written to it before it is replaced. An agent's `createRoadmap` that
  waited the same way answers `stale_write` when the roadmap changed
  meanwhile, and writes a file's pending edits before replacing it
  (`autosave_timeout` when they cannot be written). A Save As, from a tab or
  an agent, that gets its turn after another tab opened a different roadmap
  saves nothing. An agent's `saveFile` answers once the file is written, and
  with `save_error` when it could not be.
- **The tab opens for any agent.** The browser opens on the first tool call
  of whichever agent session makes it, not only the one that started the
  server.
- **`getEventApiStatus` says where to look.** In browser mode it adds
  `mode: "browser"` and `browserUrl`.
- **Stopping is safe.** A browser-mode server that stops writes only what it
  still had to save, so a change another program saved to the roadmap file a
  moment earlier is kept. When the agent host sends a stop signal and closes
  the connection at the same time, the server still finishes writing before
  it exits. Edits that cannot be written to their file at that point go to
  `roadmap-recovered-<time>.json` in the workspace folder, like those of a
  roadmap that was never saved.

### Changed

- **Two ways to run RoadRaven, each for a purpose.** The README and the npm
  page now lead with "Start now" (`npx @roadraven/mcp`, in your browser,
  nothing to install) and "Keep it open" (the desktop app runs without an
  agent session, updates itself and sets up Claude Code and OpenCode in one
  click). In the browser, the terminal prints one line about the app, the
  File menu has a "Get the app" item, and one dismissible message appears
  when RoadRaven stops with your agent session. None of these appear on
  macOS, where there is no desktop app yet.
- **`@roadraven/mcp` installs with no dependencies.** Everything is bundled,
  so a first `npx` run downloads one 0.8 MB package.
- **`openFile` and `saveFileAs` take a relative path from the agent's own
  project folder**, in both modes. The desktop app still refuses a path
  outside the folder of the open roadmap.
- **The MCP server exits when its client closes**, instead of living on.

### Fixed

- **Cards with long titles no longer overlap.** The tree gave every card a
  100px slot. A card with a title of three or four lines, a branch or pull
  request line and a progress line is taller than that, so it ran into its
  siblings in the left-to-right layout and into its children top-to-bottom.
  The slot is now as tall as the roadmap's tallest card. Trees whose cards fit
  the old slot look exactly as before.

- **A change another program makes to the open roadmap is noticed after a
  save.** The app stopped watching a roadmap file after its own first save to
  it, and never watched one created by Save As, so a later change made by
  an editor or `git` went unseen and the next save wrote over it. A change
  made within two seconds of the app's own save was taken for that save;
  it is now told apart by the file itself. A file that is removed and put
  back a moment later, as a branch switch does, is picked up again, also when
  its folder went with it. In the desktop app and in browser mode.
- **Browser mode does not rewrite a file nobody edited.** Autosave wrote the
  open file again two seconds after every load and every thirty seconds,
  from its own copy, which could undo what another program had just written
  there. In browser mode a save now writes only when the roadmap has changes
  the file does not have, or the file is gone: a roadmap file another
  program removed is written again on Save, before the roadmap is replaced
  or closed, and when the server stops.

### Known limits

- Browser mode's start-up is tested on macOS, Windows and Linux on every
  pull request; the tool-by-tool comparison with the desktop app and the
  hostile-page tests ran on Linux only.
- When another program changes the roadmap file while browser mode has
  edits of its own that are not written yet, RoadRaven keeps its own version
  and writes it. The desktop app still writes the open file every thirty
  seconds whether or not it changed.
- The Claude Code plugin still starts the server copy that the desktop app
  installs, which has no browser mode: with the app closed its tools answer
  `app_not_running`. Use `npx @roadraven/mcp` for browser mode.
- With `eventApi.port` or `ROADRAVEN_EVENT_PORT` set, the desktop app cannot
  take that port over from a running browser-mode server; stop the server
  first.

## [0.9.4] - 2026-12-30

### Fixed

- **A Claude Code session no longer hangs after a compaction.** With the
  RoadRaven pane installed, the app open and its roadmap in the session's
  project, a compaction left the session on "Running SessionStart hooks…"
  while the pane asked RoadRaven for the roadmap about 7 times a second,
  until the app was closed. The pane's own read counted as a RoadRaven call
  that needed a refresh, so each read asked for the next one. The pane now
  reads once there. Seen with Claude Code 2.1.358 and the 0.9.3 pane.
- **One refresh of the pane reads the roadmap at most three times**, however
  many writes land while it reads. The 4-second poll picks up the rest.

## [0.9.3] - 2026-12-18

### Changed

- **The Claude Code plugin runs the app's own MCP server.** Instead of
  `npx -y @roadraven/mcp@<version>`, the plugin starts the copy the app
  installs in its user-data folder and updates at every start, so the plugin
  and the app can no longer run different versions, even when Claude Code
  has not updated the plugin. The app now installs that copy at startup even
  if the Setup Wizard never ran. Without the app, the plugin's server exits
  with a message saying to install it.
- **The plugin refuses a server file from an app that is too old.** RoadRaven
  0.9.2 and older leave their own server at the path the plugin starts, and
  that server drops `notesMode` and `git`, so an append became a replace. The
  app now ends every server file it installs with a version line. The plugin
  refuses a file without it or from an app older than a fixed minimum, now
  0.9.3, and says which file, which version it found and to install RoadRaven
  0.9.3 or later. The minimum moves only when the server changes in a way the
  plugin depends on, so a plugin update that arrives before the app update
  keeps working. `invalid_git` joins the
  shared list of error codes.
- **The RoadRaven pane links agents to nodes from the brief.** A line
  `RoadRaven node: <id>` in the brief makes the agent that is started the
  owner of that node, without the agent calling RoadRaven; `RoadRaven node:
  none (<reason>)` records that there is none and keeps the agent out of the
  "agents without a node" warning. The orchestrator setting a status on a node
  a running agent owns no longer takes the node away from that agent. A
  marker that names an unknown node adds one note and blocks nothing, and a
  failure inside the pane no longer fails a tool call, a start or a turn.
- **The pane stays silent for another project's roadmap and while the app is
  closed.** It acts only when the open roadmap's folder is the session's
  project folder or one above it. Otherwise it does not open by itself and
  shows one quiet line naming the other file. A RoadRaven tool call refreshes
  the pane only while the app answers, so a closed app no longer costs an MCP
  call per event.
- **After a compaction or a resume, the pane tells the session where the
  roadmap stands.** One note (never a prompt) names the roadmap file, the
  nodes this session's agents own with their status, and the agents still
  running with their node, and says the RoadRaven tools may need loading
  again. Nothing is added after a start, `/clear` or a fork, for a
  sub-agent's compaction, while the app is closed or for another project's
  roadmap. Known limit: where Claude Code runs under managed settings (an
  organisation account), its built-in security mod passes `classic.*` events
  past plugins and the note does not arrive; the rest of the pane works.
- **The pane says when an agent finishes without touching its node.** When a
  sub-agent's run ends while it owns a node that is not completed or blocked,
  and it wrote neither a status nor notes to that node in that run, the
  session gets one note naming the agent and the node and asking to check
  the node before trusting the report. Once per run; nothing for an agent
  marked `none (<reason>)`, while the app is closed or for another
  project's roadmap.
- **`updateNodes` can append notes and says what it changed.** An item's
  `notesMode: "append"` adds a blank line and your text after the existing
  notes instead of replacing them, so one item can carry a whole transition
  (status, metadata and a progress line). The answer now has `results`, one
  entry per item: `{ nodeId, changed }` with the names of the fields that
  changed (`status`, `notes`, `metadata.<key>`, `git.<key>`) or
  `"unchanged"`. The revision advances once for the batch, and not at all when
  nothing changed. A rejected batch now names `field` and `value` next to
  `code` for each failed item.
- **`getOpenFile` reports `appVersion` and `supportedTools`.** An app that
  does not report them is older than 0.9.3. The plugin uses this to answer
  `version_mismatch` (what is needed, which app and plugin versions are in
  use) instead of acting on an app that would ignore `notesMode`, `git`,
  `branch` or `hasPr`, or does not know `updateNodes` or `revealNode` at all.
- **`mcp init` writes a fuller project section.** The block it adds to a
  `CLAUDE.md` now says to use the roadmap only through the tools, never by
  editing the file; sets the status at each event (work starts or is sent back,
  pull request open, verified and merged, needs a decision); describes `uat`
  children and the `RoadRaven node:` first line of a brief; and says what to
  check at session start. Re-running `init` replaces the old block.
- **The `orchestrate` and `work-node` skills are tighter.** Phases that can
  run at the same time are siblings under a stage; the goal node's notes are
  an overview for an agent with no earlier context. Two or more writes are one
  `updateNodes` call. A node stays active until verified and merged
  (a `uat` child, only when a human must look, holds the human's part);
  every brief starts with `RoadRaven node: <id>` or `none (<reason>)`; an
  agent given a node hands it back at `review` (or leaves it active when the
  roadmap has no `review`) for the orchestrator, which sets the done status;
  after an interruption, `findNodes` for active and waiting nodes comes first.
  What to do when the app does not answer moved to one shared page.

- **The logo glitch follows the waiting category.** It plays when a node
  enters a status of the waiting category, whatever the roadmap calls it, and
  no longer for the id `blocked` alone: a `blocked` the roadmap puts in
  another category plays nothing, and a move between two waiting statuses
  plays nothing.

### Added

- **Edit statuses… edits a roadmap's statuses.** Change Status ▸ Edit statuses… on the node menu opens the roadmap's `statusConfig` as JSON in a text area. **Save** checks it (valid JSON list, no key a status entry does not have, a category for each status of your own, unique ids, at least one `open` status, every status a node uses still listed, colours as `#rrggbb`, `rgb()` or `rgba()`) and refuses with one sentence when something is wrong; a valid list is used at once and saved with the roadmap. Saving the list clears undo history.
- **Statuses per roadmap.** A roadmap's `statusConfig` now defines its own
  statuses, each `{ id, label, color?, category? }`. Every status belongs to
  one of four fixed categories: `open`, `active`, `waiting` or `done`,
  and the app reasons in categories: done counts toward progress, active
  cards get the larger ringed look, a new node starts in the first open
  status. A new roadmap starts with five statuses: Not Started, Building,
  Review, Blocked and Completed. A file without `statusConfig` keeps the
  four it always had, and older files open and save unchanged; a custom entry
  written without a category reads as `open`. A node whose status the file
  does not know is still refused at load. Upgrading a roadmap that already
  had a `statusConfig` of its own (made by an agent or by hand): give each
  status its category in Change Status ▸ Edit statuses…; until then such a
  status reads as `open`, and a status the list does not declare stays on
  the nodes that have it but cannot be set again.
- **Custom statuses have colours.** A custom status takes its category's
  colours, or its own `color` from `statusConfig` when it is a theme colour
  value, adjusted to the theme for readability. Review has a colour family of
  its own, so it no longer looks like Building. In the theme editor the four
  status colours are named by category, and a new Review group joins them.
- **Pickers, number keys and labels follow the roadmap.** The context menu
  and the side panel list the roadmap's statuses with their labels, in its
  order. `1`-`9` set the nth status of the list (`1`-`4` are unchanged on
  a roadmap with the old four). Card and event log badges show the
  `statusConfig` label, and the event log's status filter shows labels.
- **Agents write the roadmap's statuses.** `createNode`,
  `updateNodeStatus` and `updateNodes` accept any status the roadmap
  declares, or a category name (`open`, `active`, `waiting`, `done`) for
  the roadmap's first status of that category. Anything else fails with
  `invalid_status` and a hint listing the valid ids. A roadmap that declares
  only some ids refuses the others, even built-in ones. `getStatusConfig`
  returns each status with its category, `findNodes` filters by
  `category`, and `getRoadmap`'s `hideCompleted` hides every done-category
  status. `createRoadmap` without `statusConfig` gives the five-status set;
  a custom id in its `statusConfig` needs a category.
- **The Event API takes the roadmap's statuses.** An event may carry any
  declared status id or a category name, which becomes the roadmap's first
  status of that category before it is logged and applied. An event with any
  other status is dropped, and its toast lists the valid ids and the four
  category names.
- **The RoadRaven pane reads categories.** Active work, ready UAT, backlog
  and done counts work on any status set. A new "Waiting for you" section
  appears while a node is in a waiting status (on the old four, a blocked
  node that is not UAT now shows there too). The Run brief names categories
  instead of fixed ids.
- **The skills and `mcp init` speak in categories.** `work-node` hands a
  node back at `review` (or leaves it active) instead of completing it; only
  the orchestrator or the human sets a done status. Running
  `roadraven-mcp init` again rewrites the `CLAUDE.md` block with the
  status table by category.
- **MCP dev checkout** (Preferences › Integrations): point the installed MCP
  server at a local RoadRaven checkout's build, for every agent at once.
- **A node can link to its branch and pull request.** The new `git` field is
  `{ repo, branch, pr, head }` (`repo` as `owner/name`, the repository the
  pull request belongs to; `head` is the commit a reviewer last verified, 7-40
  hex characters). `createNode` and `updateNodes` take a `git` patch (a
  `null` value deletes that key, `git: null` removes the link), `getNode` and
  `findNodes` return it, and `findNodes` filters by `branch` and `hasPr`. A
  value that does not fit fails with `invalid_git`, naming `field` and
  `value`. Roadmaps that kept the link in the metadata keys `branch`, `pr`,
  `pr_url` and `head` are read as if migrated. A write that sets `git`
  removes a legacy key only when its value was read into the link; a
  legacy-named key on a node that already has `git`, or with a value that
  cannot be read, stays as it was.
- **A side panel link section and a pill on the card** show the link. The
  section's Pull request field takes a pasted GitHub pull request link or a
  number; Branch is optional. The card shows the GitHub mark and `#209`, and
  once the repository is known (from a pasted link) the pill and the side
  panel row open the pull request in the browser. A link edit is one undo step: undoing it puts back only the legacy keys it removed
  and leaves other metadata, including keys written since, alone.

### Fixed

- **Pasting nodes copied from another roadmap no longer stops the roadmap
  from saving.** A pasted status this roadmap does not have becomes its first
  open status.
- **An event with a custom status no longer stops the roadmap from saving.**
  The Event API accepted any status listed in the file's `statusConfig`, but
  only the four built-in ones could be saved. Every declared status now saves
  (see Statuses per roadmap). A file with no `statusConfig` accepts events
  again; it used to refuse them all.

- **An agent can no longer create a roadmap with the same status id twice.**
- **An agent can no longer create a roadmap without an open status;** a new
  node would have started on a status the roadmap does not have. An empty
  list still means the built-in four.
- **A status entry from an agent with a key a status does not have** (such as
  `colour`) is refused with the key named, instead of being dropped.
- **A status id with `|` or `,` is refused when a status list is written**
  (by an agent or in the app's editor); it broke the "unknown status"
  message. A file that already has one still opens.
- **A roadmap an agent creates with its own status list puts the root on that
  list's first open status**, not on `not-started`, which the list may not
  declare.
- **Messages about an unknown status offer only the category names that
  work** in the open roadmap, and leave the category part out when none does.

## [0.9.2] - 2026-10-26

### Added

- **Agents can read a large roadmap a piece at a time.** `getRoadmap` takes
  new options, all off by default:
  - `hideCompleted`: a branch that is completed all the way down comes back
    as one short line (its title, status and how many children it has);
  - `rootId`: just one node and what is under it;
  - `depth`: only that many levels of children.
- **`findNodes` finds several statuses in one call**, for example
  `status: ["in-progress", "blocked"]` for all open work, and `omitNotes`
  leaves the notes out of the list.

### Changed

- **A read that is too large says what to do.** When a `getRoadmap`,
  `findNodes` or `getNode` answer would be cut off by Claude Code, the agent
  now gets a `result_too_large` error with a smaller read to try, instead of
  a notice it can't act on.
- The `orchestrate` skill, the CLAUDE.md snippet from `init` and the
  RoadRaven pane now read the roadmap without notes and without completed
  branches, so they stay fast on long roadmaps.

### Fixed

- **UAT notes show in the RoadRaven pane again.** On a long roadmap, a UAT
  item's notes and its "more" toggle never appeared, and notes written after
  the item was created didn't show up. The pane now fetches only the notes of
  the items it shows, and refreshes them whenever the roadmap changes.

## [0.9.1] - 2026-10-19

### Added

- **The background raven reacts to your roadmap.** The faint RoadRaven logo
  behind the canvas plays a short effect when something happens:
  - an agent connects: a pulse runs along the circuit lines;
  - a node is completed: a shimmer;
  - every node in a group is completed: a colour aurora;
  - a file opens or an agent updates several nodes at once: a power surge;
  - a node is blocked or a save fails: a glitch.

  While nothing is happening, bits drift off the logo every 10 to 60 seconds.
  Effects never stack, they stop when the window is hidden, and they stay off
  when your system asks for reduced motion. To turn them off, clear
  **Preferences › Appearance › Animate the background logo**.
- **The RoadRaven pane in Claude Code has a raven.** A small animated raven
  sits in the pane's header. It moves faster while agents are working and
  holds still with reduced motion or a screen reader. Progress bars now slide
  to their new value instead of jumping.
- **Optional raven spinner.** Set the RoadRaven HUD plugin's `spinner` option
  to `raven`, and Claude Code's spinner uses raven verbs while RoadRaven is
  connected. It also shows the node an agent is working on, for example
  `Circling… · RR ▸ Wire auth`. The default, `classic`, leaves the spinner
  unchanged.

## [0.9.0] - 2026-10-12

### Added

- **The Setup Wizard installs the Claude Code plugin.** Choosing Claude Code
  now installs the RoadRaven plugin (the tools, the `orchestrate` and
  `work-node` skills and the terminal pane) with the `claude` command, not
  just the MCP server. If `claude` can't be found or the install fails, the
  wizard sets up the MCP server as before and shows the commands to run.
  Once the plugin is installed, the wizard removes its own copy of the MCP
  server, so Claude Code doesn't list the RoadRaven tools twice.
- **Install and update the plugin from the app.** When the plugin is missing
  or out of date, RoadRaven offers a dialog with one button that runs the
  install or update and shows each step. If it fails, it shows the error and
  the commands to copy.
- **Go to app from the RoadRaven pane.** A **↗ Show in app** button on each pane row selects
  that item in RoadRaven, centres it and opens its notes. Agents can do the
  same with the new `revealNode` tool.

### Fixed

- **Updates work on Linux.** The app's runtime didn't trust any certificate
  authority on Linux, so every update check failed with "unable to get local
  issuer certificate". The app now uses the system's certificates.
- **The Setup Wizard keeps `~/.claude.json` private.** When it wrote Claude
  Code's config, earlier versions left the file readable by other users on
  the computer (mode 0644 instead of 0600) and replaced a symlinked config
  with a plain file. It now keeps the file's permissions and writes through
  the link. If you ran the wizard on Linux or macOS before, run
  `chmod 600 ~/.claude.json` once.
- **Dropdowns open on Linux.** The Status and Type menus in the side panel
  and the Event Log filters didn't open on Linux, because the app's Linux
  browser engine can't show native drop-down lists. They are now the same
  in-app menus the rest of RoadRaven uses.
- **A failed update check is visible.** Preferences shows the error as an
  alert, and the Check for updates button no longer flashes while checking.
- **Agents no longer see "RoadRaven is not running" after a restart.** An app
  instance that was still closing could delete the file the next instance
  had just written to tell agents where to connect. It now deletes only its
  own.
- **The RoadRaven pane:** every UAT item you mark can carry a note, Pass as
  well as Fail; a re-tested UAT item notifies you again; a failed
  item waits for the agent's fix instead of offering Pass; refreshes no longer
  overlap and skip work when nothing changed; agent labels survive switching
  files; the follow-app theme works on Windows and macOS. A reload in the
  middle of a refresh no longer leaves the pane, Send or Run stuck, and
  opening an untitled roadmap no longer wipes the previous file's agent
  labels.
- **Plugin install on Windows.** When an install step times out, RoadRaven
  stops the whole `claude` process, not just the command prompt that started
  it. If `claude` sits in a folder whose name has `&`, `^` or `%`, RoadRaven
  doesn't run it and shows the commands instead. The commands to copy come
  one per line, so they also work in the Windows command prompt.
- **Dropdown keys.** With a dropdown button focused, Enter, Space and the
  arrow keys open the menu instead of editing the selected node. Long lists
  scroll inside the window, and the current choice has a ✓.

### Changed

- **Smaller MCP replies.** Tool results are compact JSON, `findNodes` returns
  matches without their subtrees, and `getRoadmap({ omitNotes: true })` also
  leaves out timestamps, so agents stay under Claude Code's result limit on
  big roadmaps.
- `bun run verify` prints nothing on a passing run, and a desktop test fails
  on an unexpected `console.error` or `console.warn`.

## [0.8.9] - 2026-10-10

### Fixed

- **The app now tells you when the Claude Code plugin is a patch version
  behind.** The version-mismatch toast compared only major.minor, so after
  updating the app from 0.8.7 to 0.8.8 a plugin user saw nothing, kept the old
  plugin and never got the RoadRaven HUD. Any version difference (patch and
  prerelease included) now shows the toast with the plugin update commands.
- **The RoadRaven HUD works on large roadmaps.** A roadmap with long notes
  outgrew Claude Code's MCP result limit and the pane showed "JSON Parse
  error". The pane now polls without notes (new `getRoadmap({ omitNotes })`),
  fetches UAT notes only when UAT items change, and says plainly when a
  roadmap is still too large.
- **Event-server and agent logs reach `roadraven.log`.** Connection, version
  and agent-request lines were dropped because their logger category wasn't
  configured.

### Changed

- Release tooling: `bun run release:smoke` installs and upgrades the Claude
  Code plugins (from the previous tag, using the app's update commands) in an
  isolated Claude config before tagging; `bun run release:verify` checks the
  GitHub release, npm, the MCP Registry and the marketplace after it. The
  runbook is [docs/releasing.md](docs/releasing.md). The event-server tests
  now run in CI and `bun run verify`, and a test checks that every logger
  category writes somewhere.

## [0.8.8] - 2026-10-10

### Added

- **RoadRaven HUD for Claude Code** (`plugins/roadraven-hud`). A Claude Code
  mod that draws a live RoadRaven pane inside your session, fed by the
  RoadRaven MCP server. It installs with the roadraven plugin
  (`/plugin install roadraven@roadraven` pulls it in as a dependency).
  Existing plugin users need `/plugin marketplace update roadraven`,
  `/plugin update roadraven@roadraven` and `/plugin install
  roadraven-hud@roadraven`; the update toast that suggests this only appears
  from 0.8.9 on.
  The pane opens by itself once RoadRaven is running with a roadmap open, and
  `/roadraven` opens it any time.
  - **Active work.** Every in-progress node, with the agent working on it,
    its model and effort, elapsed time, the current action and, once it
    finishes, the tokens it used. Phases that only wait on your acceptance
    checks show as *awaiting UAT*. Agent labels survive a Claude Code restart.
  - **UAT.** Nodes of type `uat` show once an agent marks them ready
    (`in-progress`); failed ones (`blocked`) show their latest reason and can
    be re-tested. Mark a batch Pass or Fail, with a note per failed item, and
    **Send** writes every status in one atomic write, appends each failure
    note to its node and wakes the orchestrator with one summary.
  - **Backlog.** Not-started nodes, each with **Run** (a one-off agent for
    that node, after a confirmation that shows the node) and **Next** (marks
    it as priority). The orchestrator is told either way.
  - Toasts for UAT items as they become ready, a status line entry, full
    notes behind a `more` toggle, plain connection states with **Retry**, and
    the app's themes (following the app's theme by default, or a fixed one).
- The `orchestrate` and `work-node` skills take nodes you marked priority
  (**Next**) first, and create acceptance checks as `uat` nodes with test
  steps, marking them ready only after the work they check is verified.

### Fixed

- **Agent notes no longer get overwritten in an open notes editor.** With a
  node's notes open in Edit or Split mode, text an agent appended did not
  appear, and your next keystroke saved the old text over it. The editor now
  picks up outside changes, keeps an agent's append that arrives while your
  edit is waiting to be saved, and keeps those syncs out of undo.
- **Selected text in the side panel can be copied.** Selections are copied
  natively instead of being swallowed by the keyboard router, and the panel
  gains a **Copy notes** button.
- The HUD draws roadmap text without control characters, and node titles
  handed to a model are quoted as roadmap data.

## [0.8.7] - 2026-09-29

### Added

- **Skills for Claude Code.** Installing the Claude Code plugin now also
  brings two skills. `roadraven:orchestrate` plans a piece of work as a
  roadmap tree and runs it phase by phase with sub-agents, checking each
  phase with your project's own test and lint commands.
  `roadraven:work-node` is how one task gets done: claim a node, checkpoint
  into its notes, stay inside the agreed files, report. They work in any
  language, and fall back to a markdown worklog when the app is not
  available. The Setup Wizard and `npx` install paths give the tools only.
- The MCP server has its own README (shown on its npm page) and carries the
  metadata needed to list it in the MCP Registry.
- A showreel of the app, linked from the README.

### Changed

- **The update prompt stays with you through the whole update.** It remains
  open as one card from "update available" through the download to
  **Restart to update**, with a progress bar and a **Hide** button while
  downloading. A failed download is reported on the same card. The
  status-bar pill shows the same phases ("Downloading 42%", then "Update
  ready").
- An update downloaded in an earlier session is offered as ready on the next
  launch instead of asking to download again.

### Fixed

- With the desktop app closed, MCP tools answered "Roadmap Viewer is not
  running." — the app's old name, and without the `app_not_running` code the
  documentation tells agents to expect. They now answer
  `Error (app_not_running): RoadRaven is not running. Start the app and retry.`

## [0.8.6] - 2026-09-26

### Added

- **Screenshot showcase tooling** (`bun run screenshots`). Captures real
  scenes of the app in every built-in theme at 1×, 2× or 3× device scale,
  builds a local gallery (`artifacts/showcase/index.html`) of every
  scene × theme, and composes promo images (README hero, social card,
  square feature) from the captures with the app version read from
  `package.json`. What the tree shows and what the cards say are two
  tracked JSON files under `packages/desktop/scripts/screenshots/fixtures/`
  that can be edited in RoadRaven itself. Publishing into `screenshots/`
  is an explicit `--publish` step; a default run never writes there.
- The demo roadmap in the README is RoadRaven's own 0.8 release line.

### Changed

- The plugin badge's DOM attribute (`data-plugin-id`) is part of the
  exported DOM contract (`NODE_PLUGIN_ATTR`), and `packages/desktop/scripts`
  is typechecked by `typecheck:tests`.
- `screenshots/` holds a curated set of nine images instead of the 0.8.5
  CFA proof-of-concept set; `screenshots:cfa` now captures the CFA overview
  only.

## [0.8.5] - 2026-09-25

### Added

- **In-app updates.** Installed stable and canary builds check for a newer
  version about 10 seconds after launch and ask before downloading it.
  Once it is downloaded, Preferences › About shows the update and a
  **Restart to update** button, and a status-bar pill says "Update ready".
  Restarting flushes unsaved work first and prompts to save an untitled
  roadmap, same as closing the app. A **Check for updates when RoadRaven
  starts** preference turns off the launch check; dev builds never update.
- Themed screenshot tooling for the docs (`bun run screenshots:cfa`):
  captures the CFA sample roadmap in every built-in theme and generates a
  collage from the set.

### Changed

- The log file is rotated, not truncated, on launch: an existing
  `roadraven.log` is renamed to `roadraven.log.1` (overwriting an older
  `.1`) before the new session's writer opens, so a relaunch — including an
  in-app update's restart — no longer erases the log of the session that
  just ran.

### Fixed

- The release pipeline now verifies the previous GitHub Release has its
  update manifest before building, so delta patches are generated reliably
  instead of silently falling back to a full-bundle-only update when the
  release was published ahead of the build jobs.

## [0.8.4] - 2026-09-24

### Added

- **Status at a glance.** Every node card carries a small diagonal ribbon
  across its top-right corner in its status colour, next to the stripe it
  already had. **In Progress** cards are a little larger, with a coloured
  border and ring. Every node with children says how far along it is
  (`2 / 5 done`), and an In Progress leaf that Claude Code just touched
  says `last event 12s ago`. A node's **type** now shows as a small chip beside the status
  badge.
- **Layout knobs.** A new button next to the TB / LR toggle opens three
  per-file controls: sibling gap, depth gap and card density (comfortable
  or compact). They apply as you drag the slider and are remembered for
  that file.
- **Custom layout.** Tick **Custom layout** in the same popover and cards
  become draggable: move a card, its connectors follow, and the position is
  remembered for that file and that orientation. Untick to snap back to
  the automatic layout without losing the positions; **Reset positions**
  clears them. None of this is written into the roadmap file, so agents
  and the MCP tools keep working with the plain tree.
- **Collapse that stays collapsed.** Collapsing a subtree now survives
  adding, deleting, moving and pasting nodes, and reopening the file. The
  empty-canvas right-click menu gains **Expand all**, **Collapse all**,
  **Collapse to depth 1** and **Collapse to depth 2**.
- **More keyboard editing.** `Alt+↓` (TB) / `Alt+→` (LR) indents the
  focused node under its previous sibling; `Alt+↑` / `Alt+←` outdents it
  to sit after its parent. Both are in the node's right-click menu too,
  with their shortcuts shown for the current layout.
  Keys `1` `2` `3` `4` set Not Started, In Progress, Completed, Blocked.
- **Undo and redo.** `Ctrl+Z` undoes your last edit, `Ctrl+Y` or
  `Ctrl+Shift+Z` redoes it, up to 50 steps. Typing in the notes editor
  counts as one step. Edits made by an agent over MCP are not undone —
  only yours.

### Changed

- **Reorder follows the layout.** In TB, `Ctrl+←` / `Ctrl+→` move a node
  before or after its neighbour, matching how `←` / `→` navigate. The old
  `Ctrl+↑` / `Ctrl+↓` pair still works in both layouts.
- The layout orientation you pick for a file is restored when that file
  opens again. It was saved before but never read back.
- Opening a different file no longer carries over the previous file's view
  settings.
- The default layout is roomier: sibling cards sit a little further apart
  and levels are further apart, so the tree reads more clearly. Files that
  already saved their own layout knobs keep them.
- react-d3-tree 3.6.6 → 3.6.7 (maintenance release).

### Fixed

- A file's per-file settings could be partly overwritten when one setting
  was saved (a layout toggle dropped the file's other stored settings).

## [0.8.3] - 2026-09-23

### Added

- **Your own themes.** A theme is now a small JSON file, and RoadRaven keeps
  yours in its own themes folder. In Preferences → Theme: **Duplicate
  current theme…** writes a copy of whatever you are looking at and switches
  to it, **Import theme file…** brings in a file someone sent you, and
  **Open themes folder** shows you where they live. Edit a file in any text
  editor and the app repaints as you save — no restart. Your themes appear
  in the theme picker under "Your themes"; a broken file gets a badge with
  the reason instead of breaking anything, and if the theme you had
  selected goes missing the app opens in Amber, says so once, and keeps
  your setting so restoring the file brings it back.
- **A theme editor** — Preferences → Theme → **Edit…**. It opens beside the
  canvas rather than over it, and the canvas *is* the preview: every colour
  you change repaints the real nodes, badges and menus as you type. Twelve
  colours are enough for a complete theme; **Advanced** exposes everything
  else with its automatically derived value shown until you override it.
  Next to each colour the editor lists every place that colour is read
  against another, with a live **pass / warn / fail** contrast check — the
  same rules the built-in themes are held to — and a one-click **Suggest
  fix** that nudges a failing colour until it passes. Changes save to the
  file automatically. **Hide** collapses the editor to a small pill so you
  can use the app with the theme applied; hold the eye button (or `Alt`) to
  peek at the canvas underneath. Built-in themes are read-only, so Edit… on
  one first makes a copy and edits that.
- **Deleting a theme you made.** In the theme picker, each entry under
  "Your themes" has a small **×** (shown when you hover the row or reach it
  with the keyboard — `Tab` from the row, or press `Delete` on it). It asks
  first, then removes the theme's file. Deleting the theme you are using
  switches you to Amber and remembers that, so the app does not go looking
  for the missing theme next time.
- **Contrast is now checked, not eyeballed.** Every built-in theme passes a
  WCAG 2.x contrast check twice in CI: once on its colour values and once
  on the rendered app in a real browser, so a stylesheet rule can no longer
  quietly override a readable colour. Theme authors get the same report
  from `bun run theme:lint`.

### Changed

- **Amber is the new default theme** on a fresh install and whenever a
  saved theme cannot be found. An existing saved preference is left alone.
- Slate's headings are a step heavier (semibold rather than medium) now
  that every theme's heading style comes from the same place.
- The lines connecting nodes are a little stronger in every theme, so the
  tree's structure still reads on a dim screen or a projector.
- The per-file `themeConfig` override (status colours and node shape set
  inside a roadmap file) has been removed. It was never wired up and never
  shipped as a working feature; a roadmap file that carries the key still
  opens and keeps it untouched. A file's `statusConfig` colours continue to
  work as before.

### Fixed

- **Contrast** and **Moss**: node titles were close to invisible on the
  white and cream cards. They are now dark on the card, while the rest of
  the interface keeps its light-on-dark text.
- **Contrast**: the Completed and Blocked status stripes were white on a
  white card — you could not tell which status a node had — and the Not
  started badge was too faint. Stripes and badges are readable now.
- **Light**: the Completed and In progress badges used pale green and pale
  blue on white; both are deeper now.
- **Moss**: menu, sidebar and status-bar text was a murky olive-grey that
  failed on every surface; it is cream now, and the theme's status inks and
  accent were retuned to match.
- **Paper**, **Amber**, **Slate**: the faintest text tier (section headings,
  shortcut hints, placeholder text) was too dim to read comfortably.
- **Dark**: the Not started badge was too dim.
- The theme picker's colour swatches are generated from the theme itself,
  so a swatch can no longer show a colour the theme stopped using (Light's
  did).

## [0.8.2] - 2026-09-22

### Added

- A **File menu** in the top bar: New, Open…, Open Recent ▸, Save, Save As…,
  Reveal in Folder, Copy Path and Close File, with live enablement and
  shortcut hints. Shortcuts: `Ctrl+N` new, `Ctrl+O` open, `Ctrl+S` save now,
  `Ctrl+Shift+S` save as, `Ctrl+B` toggle the sidebar, `Ctrl+,` preferences
  (`⌘` on macOS). Save and Save As also work while a text field has the
  caret, so you can save from the notes editor.
- A **document chip** in the top-bar centre shows the open file's name with a
  save-state dot; its tooltip carries the full path and any linked (`$ref`)
  files, and clicking it opens the File menu. The OS window title mirrors the
  open file.
- **Preferences** behind the top-bar cog (or `Ctrl+,`): theme, "Reopen last
  roadmap on launch", the Event API WebSocket port (applies after restart),
  the Agent API on/off switch (immediate), an Integrations button that opens
  the setup wizard, and an About section with the app version and
  Documentation / Releases links.
- **Reopen last file on launch** — the most recent roadmap opens on start
  unless you switch it off in Preferences.
- An **Outline** section in the sidebar: an indented list of every node with
  its status dot. Click a row to select the node and reveal it on the canvas
  (collapsed ancestors expand and the side panel opens, as on a canvas
  click). Expand/collapse in the outline is independent of the canvas.
  `↑`/`↓`, `←`/`→`, `Home`/`End` and `Enter`/`Space` navigate it from the
  keyboard; a status tick from an integration re-renders only the changed
  row.
- A **context menu on recent files** (Open, Reveal in Folder, Remove from
  Recent, Clear Recent). The open file's row is highlighted, the list
  refreshes as soon as it changes, and a recent file that no longer exists
  is dropped from the list with a toast when you try to open it.
- A **Discard changes?** dialog guards unsaved edits in an untitled document
  when you choose New, Open, Close File, or close the window.
- The sidebar is **resizable**: drag its right edge (160–480 px), use the
  arrow keys on the handle, or double-click it to restore the default width.
  The width is remembered across launches.

### Changed

- The sidebar is now **Files**. Collapsed, its rail shows one icon per
  section (Recent Files, Outline) that expands the sidebar and scrolls to
  that section, instead of an unlabelled icon per recent file. The empty
  Preferences and Help buttons are gone; Preferences lives in the top bar.
- The footer shows status only (Event API status, save indicator, node
  count); the file name moved to the document chip.
- **New** and the **samples** open as untitled documents. The Save As dialog
  appears after the first real edit rather than the moment the document
  opens, so `File > New` no longer pops a native dialog immediately.
- **Save As** opens in the folder of the current file, writes the root file
  only, and warns when linked `$ref` files were merged into the standalone
  copy.
- Closing the window with unsaved untitled edits asks first. If the renderer
  does not answer within 3 seconds the window closes anyway.
- The app version has one source, `packages/desktop/package.json`; the main
  process, the Electrobun config and the renderer derive from it, and the
  footer shows the running version.
- Search matches node titles only by default; a toggle in the search box
  includes notes, and the choice is remembered.
- Deferred to a later release: drag-and-drop to open a file (the Electrobun
  2 view runtime exposes no path for dropped files) and a native application
  menu.

### Fixed

- The top-bar zoom buttons did nothing. Each press now steps the camera ×1.2
  about the centre of the canvas, clamped to the tree's zoom range.
- The recent-files list could go stale after Save As or Close File; it now
  refreshes after any change made from inside the app.

## [0.8.1] - 2026-09-22

### Added

- One-line Windows install (`irm … | iex`) that verifies the installer's
  checksum before running it.
- When the connected MCP server's version does not match the app's, the
  warning now shows how to fix it (pin `@roadraven/mcp` to the app version).
- CI runs the Playwright `ui` specs and typechecks the whole `tests/` folder
  on pull requests.

### Changed

- Canvas focus is real DOM focus with a roving `tabindex`: focus requests are
  explicit and reveal the node with DOM-measured scrolling, the canvas and
  side panel hand focus to each other (`F6`), and creating a node goes
  through one create-and-rename path that respects collapsed ancestors.
- One **Fit to View** implementation shared by every caller, instead of
  several slightly different ones.
- Canvas performance: node cards are memoised and context-menu state no
  longer lives in `Canvas`, so a status tick re-renders one card, not the
  tree. A 1.4k-node interaction probe guards this in the `ui` Playwright
  project.
- App identifier set to `io.github.shuffzord.roadraven`.

### Fixed

- The store's viewport now stays in sync with pan and zoom gestures, so Fit
  to View and focus reveals start from where the canvas actually is instead
  of a stale position.
## [0.8.0] - 2026-09-23

First stable 0.8 release; everything from 0.8.0-beta.1 below, plus:

### Added

- **One-line installers.** Linux:
  `curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.sh | sh`;
  Windows:
  `irm https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.ps1 | iex`.
  Both download the latest release, verify it against the release's
  `SHA256SUMS`, and refuse to install on a checksum mismatch.
- Releases ship a `SHA256SUMS` asset and GitHub build attestations
  (`gh attestation verify <file> --repo Shuffzord/RoadRaven`).
- `@roadraven/mcp` is published on npm, so the Claude Code marketplace plugin
  and the `npx -y @roadraven/mcp@0.8.0` one-liner work.
- The version-mismatch toast now tells you how to fix it for the way the
  server was installed (Setup Wizard, Claude Code plugin, or npm), with a
  **Copy** button where there is a command to run. A wizard-installed server
  is updated automatically at app startup.

### Changed

- **Windows uses the system WebView2** instead of bundling CEF: the Windows
  installer drops from ~260 MB to ~18 MB.
- **App identifier is now `io.github.shuffzord.roadraven`** (was the
  Electrobun template default `RoadRaven.electrobun.dev`). New installs land
  in `%LOCALAPPDATA%\io.github.shuffzord.roadraven\stable`
  (Linux: `~/.local/share/io.github.shuffzord.roadraven/`). Settings, recent
  files and backups stay in `%LOCALAPPDATA%\RoadRaven` and carry over.
  **Upgrading from v0.6:** the old install in
  `%LOCALAPPDATA%\RoadRaven.electrobun.dev\` and its Start-menu shortcut are
  not removed (v0.6 had no uninstaller) — delete them by hand.
- `bun install` is required for development; `npm`/`pnpm`/`yarn install` are
  rejected with an explanatory error.

## [0.8.0-beta.1] - 2026-09-20

### Added

- Setup Wizard now detects and registers **OpenCode** alongside Claude Code,
  with a checkbox per detected host. Registers into
  `~/.config/opencode/opencode.json` (`mcp` key, `command` as an array),
  distinct from Claude Code's `~/.claude.json` (`mcpServers`, split
  `command`/`args`).
- The wizard **defers to the RoadRaven Claude Code plugin** for Claude Code
  when it's already installed, instead of registering a second server — two
  installs would mean two running server processes and a duplicated,
  differently-namespaced tool set.
- RoadRaven ships as a **Claude Code marketplace plugin**:
  `/plugin marketplace add Shuffzord/RoadRaven` then
  `/plugin install roadraven@roadraven`.
- The app now reads the connected MCP server's real version from its hello
  frame and warns on a `major.minor` mismatch with the app's own version.

### Changed

- **Migrated from Electrobun 1.18.1 to 2.0.1.** The main process now runs on
  **Cottontail** (2.x's default main-process runtime). The toolchain is
  Hutch-projected into a gitignored `.hutch/devkit`, created automatically by
  a new root `postinstall` (`electrobun prepare`) so a clean checkout has a
  working build without a manual step.
- Electrobun touchpoints isolated behind an adapter seam
  (`src/bun/platform/{window,lifecycle,updater,dialogs,notifications}.ts`)
  ahead of the migration, so the version swap touched five small files
  instead of scattered call sites across the main process.
- `tsconfig.json` maps the two Electrobun path specifiers
  (`electrobun/bun`, `electrobun/view`) explicitly instead of extending the
  devkit's own tsconfig, avoiding a TypeScript 6 error on the devkit's
  `baseUrl`.
- Renamed the npm package **`@roadraven/plugin-claude-code` → `@roadraven/mcp`**
  — the server speaks plain MCP over WebSocket and serves any host, not just
  Claude Code.
- `bump-version.ts` now also rewrites the plugin manifest, the marketplace
  entry, and the pinned `@roadraven/mcp` version in the plugin's `.mcp.json`,
  so a release can't leave the plugin pointing at a stale published version.
- `index.ts` (696 lines, all RPC handlers plus window/event-server/updater
  wiring) decomposed into per-domain RPC modules under
  `rpc/{file,dialog,setup,eventApi}Rpc.ts` — mechanical move, no behavior
  change.
- Release artifact naming updated for Electrobun 2.x, which drops the
  channel prefix from installer wrappers (`win-x64-RoadRaven-Setup.zip`, not
  `stable-win-x64-...`); the updater triplet (`update.json`, `.tar.zst`,
  `.patch`) keeps its `stable-<os>-<arch>-` prefix so 1.x clients can still
  consume a 2.0 release.
- Root `vitest.config.ts` now delegates to each workspace's own config via
  `test.projects` instead of falling back to Vitest's default recursive
  glob, which had been sweeping up 78 unrelated test files from the
  projected devkit.

### Fixed

- A race where an MCP client reconnecting from an earlier session (e.g. a
  leftover server process) could hit the Event API port before `mainWindow`
  existed, crashing the main process with `"undefined is not an object
  (evaluating 'mainWindow.webview')"`. The event-server push callbacks now
  guard on `mainWindow` and drop the fire-and-forget notification instead of
  dereferencing a window that isn't there yet.
- The release workflow's artifact upload glob (`stable-win-x64-*.zip`) no
  longer matched Electrobun 2.x's installer filenames, which would have
  published a GitHub release with **no installer attached** — silently,
  since `upload-artifact` only fails when every pattern in a step matches
  nothing, and the tarball/manifest globs still hit.
- The MCP server's reported version was hardcoded to `0.1.0` regardless of
  the package's actual version; it now reads from `package.json`.
