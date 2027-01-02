# See another tool's plan files in RoadRaven

If a repo already holds a plan written by spec-kit, GSD, BMAD, Task Master,
Backlog.md or plain markdown checklists, RoadRaven can show it as a tree that
follows those files. Nothing changes in how you work, and the plan files are
only read.

![Three plans, from GSD, BMAD and a markdown checklist, each beside RoadRaven in a browser tab: GSD writes a plan's summary file, a BMAD ticket's status changes to done, a checklist box is ticked, and each time the matching card turns done a moment later](../screenshots/plan-readers/live.gif)

Without the desktop app, run RoadRaven in your project folder:

```bash
npx @roadraven/mcp
```

It finds the plan files, opens them as a tree in a browser tab, and follows
them. `serve` reopens the roadmap you last had open in a folder, so if that was
another one, open `.roadraven/plans.roadmap.json` from the File menu.

With the desktop app running, keep the view with the `plans` command and open
`.roadraven/plans.roadmap.json` in the app (File > Open, once):

```bash
npx @roadraven/mcp plans /path/to/project
```

| Option of `plans` | Effect |
|---|---|
| `--once` | Write the roadmap and exit |
| `--out <file>` | Write it somewhere else |

An MCP server that an agent starts does not open the plan view by itself. When
the view is the open roadmap, an agent can read it, and its edits are refused
with the name of the plan file to edit instead.

## What is read, and how it becomes cards

### spec-kit

Checked against specify-cli 1.5.1 (December 2026).

**Read:** the `tasks.md` of each feature folder: the folders under `specs/`,
and the folder `.specify/feature.json` names, which may be anywhere in the
project.

Each feature is a card, each heading with tasks a card under it (a phase, and
a section inside a phase), and each checkbox a task. spec-kit itself writes two
marks: `[ ]` for a task to do, and `[X]` or `[x]` for one that is done.
RoadRaven also understands three marks spec-kit does not write: `[~]` and `[/]`
for in progress, and a struck-out `[-]` for cancelled. A feature shows once it
has a `tasks.md`; its `spec.md` and `plan.md` are not plans and are not shown.
Until then, a `plan.md` with checkboxes can show under Checklists.

spec-kit has no "in progress" mark. RoadRaven shows the current feature as in
progress, and its first unticked task too once one of its tasks is ticked. The
current feature is the one `.specify/feature.json` names; a `feature.json` that
names a folder outside the one RoadRaven reads is not followed. spec-kit keeps
that file out of git (since v0.16.1), so a fresh clone has none: without it,
the current feature is the partly ticked one, when there is only one.

**Not seen:** the `SPECIFY_FEATURE_DIRECTORY` environment variable, which
spec-kit takes before `feature.json`. RoadRaven reads files only; spec-kit's
scripts normally write the variable's folder into `feature.json`, and then it
is followed. A named folder outside `specs/` is not found inside `templates/`,
`examples/` and the other folders RoadRaven leaves out when it looks for
checklists.

![Left: spec-kit plan files for a bike shop. Right: the same plan as a tree in RoadRaven's browser tab, its cards coloured done, in progress and not started](../screenshots/plan-readers/spec-kit.png)

### GSD (GSD Core, before that Get Shit Done)

Checked against `@opengsd/gsd-core` 1.26.0, the current release of the tool
that was published as `get-shit-done-cc` before. Where the two disagree, the
cards follow gsd-core.

**Read:** under `.planning/`: `ROADMAP.md`, `STATE.md`, `MILESTONES.md`,
`config.json`, the archives `milestones/<version>-ROADMAP.md` and
`milestones/<version>-phases/`, and in each folder of `phases/` the plan files
with their `SUMMARY` and `VERIFICATION` files. A plan file is
`{phase}-{plan}-PLAN.md`, the same with a slug before `-PLAN.md`, `PLAN.md`,
`{phase}-PLAN-{plan}-….md` or `plans/PLAN-NN-….md`. Also read: `quick/`,
`todos/pending/` and `seeds/`.

**Workstreams:** each `.planning/workstreams/<name>/` holds a roadmap, a state
file and phases of its own. It shows as a card with the workstream's name and
its phases under it. Todos and `config.json` are shared and stay in
`.planning/`.

**Phase ids:** numbers (`Phase 2`, `Phase 02.1`), milestone-prefixed ids
(`Phase 2-01`, folder `02-01-slug`), bracket ids (`[TL.01] 02`, folder
`TL.01-02-slug`), a `project_code` before the folder's number (`TL-01-slug`),
and, where `config.json` says `phase_naming: custom`, custom ids (`Phase PAY:`,
folder `PAY-slug`).

Each phase is a card, each of its plan files a card under it, named by the
plan's objective, and each `<task>` block a card under the plan. A phase
with no plan files yet shows the plans its roadmap section lists, as not
started. The statuses are the tool's own:

- A summary file completes a plan. A summary that says `status: blocked` shows
  the plan as blocked, and a plan that says `status: superseded` is not shown.
- A phase is **Complete** when its verification report says `passed`. With
  every plan finished and no such report it is **Executed**, or **Needs
  review** when the report says `human_needed`. A `gaps_found` report leaves it
  Executed, with the verdict in the card's notes. Before that it is In
  progress, Planned, or Not started when it has no plans.
- A passed report that lists the files it covered stops counting when the
  plan files show it is stale, and the phase is again what its plans make it
  (Executed when all are finished). That is so when the phase holds a plan or
  summary the list does not name (the tool's own list names them all, so that
  one was written after the report), and when a roadmap, state file, plan or
  summary the report covered is no longer where the report says: after
  `workstream create` moved the plan under `workstreams/default`, or after a
  phase folder was renamed. A phase the tool itself archived (`milestone
  complete`, `phases clear`, `workstream complete`) keeps its report, as it
  does in the tool: the files are looked for where that move put them.
- A tick in the roadmap completes nothing: the tool goes by the files. The one
  exception is a shipped milestone, whose phases the tool no longer lists:
  there a ticked phase shows complete.
- `STATE.md` names the phase being executed. It shows as in progress while
  plans are left in it, also before the first one is finished, where the
  tool's own progress list still says Planned. Its `Plan: N` is the Nth plan
  of that phase, not a plan's number.
- GSD records no progress per task, so the tasks of an unfinished plan show as
  not started.

Phases numbered 999.x are the backlog and show under a Backlog card. Pending
todos, seeds (with the seed's own status, such as dormant) and quick tasks
each have a card of their own; a quick task is named as the table in
`STATE.md` names it.

**Not read:** whether a file that a passed report covers has changed since,
and whether a covered file outside the plan files (source code,
`REQUIREMENTS.md`, research notes) is still there. The tool hashes every
covered file again and calls the report stale, and the phase Executed, when
one has changed or is gone; here the phase stays complete. Also not read:
completed todos, the `.phase-id` file of a phase folder, `state.json`,
requirements and research.

![Left: a GSD roadmap, state file and plan file for a bike shop. Right: the same plan in RoadRaven's browser tab, a tree with the Catalogue phase complete, Checkout in progress and Accounts planned](../screenshots/plan-readers/gsd.png)

### BMAD

Checked against BMad Method 7.3.0 (December 2026).

**Read:** BMad 7's ticket tree, in the folder that `output_folder` names in
`_bmad/config.toml` (or in `config.toml` and `config.user.toml` under
`_bmad/custom/`, which override it); the installer sets it to `_bmad-output/`.
The name is taken from the project's folder, or as it stands when it is an
absolute path in the folder the command is pointed at; on Windows it may
differ from the folder's own name in letter case. Where the config files name
no folder, the tree is read from the project's own folder, as BMad reads it. A
`_bmad-output/` folder is read as a plan folder too, wherever it is, when the
folder it is in has no `_bmad/` config file. Each `program-*`, `initiative-*`
and `epic-*` folder with its own file (`epic-checkout/epic-checkout.md`), the
`tickets/tickets.toml` in it, the story, bug and spike files and their
`-result.md` files beside that, and `backlog/`.

A program holds initiatives, an initiative holds epics, and an epic holds
tickets: stories, bugs and spikes. They show in the order `tickets.toml` lists
them, which is the order of BMad's own `tickets.py status`. A ticket that is so
far only a row in `tickets.toml` is a card too, and so is an epic or initiative
that is listed before it has a folder. The backlog is a group of its own. A
card's notes give the ticket's short name (`Story 2.2`), its description, what
it depends on and, for a blocked ticket, since when and why.

The status is BMad's word. For a ticket it is the tracker's state
(`tracker_status`) when there is one, else the status in its result file (the
`-plan.md` that BMad 7.0 to 7.2 wrote is read the same way), else the ticket
file's own. A ticket with a file and no status is `backlog`, and a row with no
file is `planned`. A program, initiative or epic shows the status its own file
names. When the file names none, BMad shows none; RoadRaven then shows done
when every card under it is closed, in progress when any has started, and
planned otherwise.

`tickets.py` refuses a tree it cannot read. RoadRaven follows the refusals
below: the top-level program, initiative or epic that holds the fault, or the
backlog, shows no cards, and the command gives the reason, in BMad's words
where it has them. A value quoted from a file is cut to 60 characters, and a
long ring to its first and last tickets.

- `tickets.toml`: not valid TOML, two kinds of table in one file, a `next_id`
  that is not a whole number, a program that lists epics or tickets.
- A row of it: no `id` that is a whole number or letters and digits, an `id`
  that another row has, an epic or initiative without a `slug` or with one that
  another row has, a `type` that is not story, spike or bug.
- A row's lists: `covers`, `after`, `references`, `notes`, `okrs`,
  `invariants` or `context` that is not a list, a ticket's `after` item that is
  neither a whole number nor text in quotes, an epic's or initiative's `after`
  item that is not a table naming one.
- A ticket file or a result file: front matter that is not valid YAML. A
  ticket file also: front matter that does not close, a `status` or
  `tracker_status` that is not one of BMad's words, an `after` that is not a
  list.
- The file of an epic, initiative or program: front matter that is not valid
  YAML, a `type` that is none of those three, a `status` that is not one of
  BMad's words.
- Two ticket files with one id, and two result files for one ticket.
- A plain number in `after` that no ticket of the same folder has, and tickets
  of one folder that wait for each other in a ring.
- Tickets that lie beside the epic's file instead of in its `tickets/` folder,
  the earlier layout that `bmad migrate` moves, and an initiative nested in
  itself.
- A config file under `_bmad/` that is not valid TOML: nothing of that project
  is shown.

Any other tree that BMad refuses is still shown as written. Two of those are
known: one `tracker_id` on two tickets, and tickets of different epics that
wait for each other in a ring.

**BMad 6:** a project whose plan is still in `sprint-status.yaml`, `epics.md`
and story files shows no BMAD cards. The command says once that RoadRaven reads
the ticket tree of BMad 7 and that `bmad migrate` converts the plan. After the
migration, its `archive-v6/` and `.v6-v7-migration-backup-*` folders are not
read.

**Not read:** an output folder outside the folder the command is pointed at,
and any folder named `fixtures`, `testdata`, `templates`, `examples`, `vendor`
or `node_modules`. Outside the plan folder a file is BMad's only by a name BMad
gives it (`tickets.toml`, a `story-`, `bug-` or `spike-` file, the file named
after its `epic-*`, `initiative-*` or `program-*` folder), so a checklist in a
folder that merely has such a name stays a checklist. Every top-level program,
initiative and epic is shown, not only the active initiative. Apart from a
plain number, which names a ticket of the same folder, what a ticket depends on
is shown as written and not checked, so a tree that BMad refuses for such a
reference still shows.

![Left: a BMAD ticket list and two result files for a bike shop. Right: the same plan in RoadRaven's browser tab, an initiative with its epics and stories coloured done, in progress, built, blocked and planned](../screenshots/plan-readers/bmad.png)

### Task Master

Checked against Task Master 0.43.1 (March 2026).

**Read:** `.taskmaster/tasks/tasks.json`, with `.taskmaster/state.json` for the
current tag and `.taskmaster/config.json` for where the tasks are kept.
`tasks/tasks.json` is read too: Task Master kept the file there before 0.16.0
(June 2025), and its current command line ignores it until
`task-master migrate` moves it.

Tasks and their subtasks, grouped by tag when there are several. The status is
the word in the file; a pending task with a started or finished subtask shows
as in progress, where Task Master itself lists it as pending.

Task Master reuses and renumbers task ids: a new task gets the highest id plus
one, so the id of a removed last task goes to the next new task, and `move`
gives a task another id. A card goes with the id, so after such a change a
card can stand for another task than before.

**Hosted storage:** when `config.json` says the tasks are kept in Task
Master's hosted service (`"storage": { "type": "api" }`), they are not in the
project and cannot be shown. The command says so; a `tasks.json` still in the
folder is shown, and may be an old copy. With the default setting Task Master
also uses the hosted service once you are logged in to it and have chosen a
brief. Nothing in the project says so, and the local file is shown as usual.
This part follows Task Master's source: it was not checked against a hosted
project.

![Left: Task Master plan files for a bike shop. Right: the same plan as a tree in RoadRaven's browser tab, its cards coloured done, in progress and not started](../screenshots/plan-readers/task-master.png)

### Backlog.md

Checked against Backlog.md 2.1.1 (December 2026).

**Read:** in `backlog/`, `.backlog/` or the folder that `backlog.config.yml`
names: the tasks `tasks/<prefix>-*.md` and `completed/<prefix>-*.md` (`task-`
unless the config sets `task_prefix`), the drafts `drafts/draft-*.md`, and the
milestones `milestones/m-*.md` and `archive/milestones/m-*.md`. The config is
`config.yml` in that folder or `backlog.config.yml` beside it, and it may lie
below the folder you run in. Any other file in these folders is not a task for
Backlog.md and is not shown.

Milestones hold tasks, subtasks sit under their parent task, and acceptance
criteria are cards under their task. A task keeps its `status`, spelled as the
config lists it; a task without one shows as "No Status", as in Backlog.md. A
ticked criterion is done.

**Which status is finished:** the last entry of `statuses` in the config, as
Backlog.md has it. The first entry is not started and every other status is in
progress. Their names do not matter: with `["Backlog", "Doing", "Done",
"Verified"]` only "Verified" is finished. A `backlog/` folder without a config
is not a project for Backlog.md; it is still shown, and there the names of the
statuses decide.

**Order:** as `backlog task list` has it: the statuses in the config's order,
and within one status by `ordinal`, then priority, then id. Subtasks are in
id order.

A subtask that names another milestone than its parent's is shown in that
milestone, where Backlog.md counts it, and its notes name the parent.

In a workspace (`projects:` in the config) each project is a group, in the
order of `backlog workspace list`. A project's milestone that a milestone of
the workspace links to is shown under it, as "[web] Launch".

**Limits:**

- Only the files as they are checked out are read. Backlog.md by default also
  lists tasks, and newer states of a task, that exist only on another git
  branch; those are not shown.
- Tasks in `completed/` are shown, though Backlog.md's board leaves them out.
  Archived tasks and archived drafts are not shown. An archived milestone is
  shown while a task still names it.
- Definition of Done items are not shown.

![Left: Backlog.md plan files for a bike shop. Right: the same plan as a tree in RoadRaven's browser tab, its cards coloured done, in progress and not started](../screenshots/plan-readers/backlog.png)

### Markdown checklists

**Read:** `TODO.md`, `PLAN.md`, `ROADMAP.md` and other plan-named markdown with checkboxes.

Each file is a card, its headings cards under it, and checkbox items nest as
they do in the file. `[x]` is done, `[~]`, `[-]` or `[/]` in progress. A
heading or a parent item takes its status from what is under it.

A checklist file shows once it has at least one checkbox or status mark;
headings and plain bullets alone do not count.

![Left: Markdown checklist plan files for a bike shop. Right: the same plan as a tree in RoadRaven's browser tab, its cards coloured done, in progress and not started](../screenshots/plan-readers/checklist.png)

## Try the samples

The pictures come from small made-up projects in
[`samples/fixtures/plans`](../samples/fixtures/plans). To see one live, run the
command in its folder and edit a file:

```bash
cd samples/fixtures/plans/gsd
npx -y @roadraven/mcp serve
```

To redraw the pictures after the canvas changes, from a checkout:

```bash
bun run screenshots:plans       # one still picture per tool
bun run screenshots:plans:gif   # live.gif; needs ffmpeg
```

Both build the package, run it on copies of the samples and write
`screenshots/plan-readers/`. Set `CHROMIUM_PATH` to use a browser already
installed instead of Playwright's.

## Things to know

- The tree is a view. An edit you make to it in RoadRaven is undone within a
  few seconds; edit the plan file instead.
- Statuses keep the tool's own names. A checkbox has only two states, so "in
  progress" is shown only where the files say it: a partly ticked group, or a
  tool's "current item" file. spec-kit shows the first unticked task of the
  feature you are on as in progress, once one of its tasks is ticked: the
  feature `.specify/feature.json` names or, only when the project has no such
  file, the only partly ticked one.
- Only checkboxes and status marks count. A section of plain bullets is left
  out, so a file whose `## Done` section is all ticked and whose `## Next`
  section is plain bullets shows as done.
- A node keeps its id when its line is moved, ticked or reworded. A line
  that is rewritten beyond recognition and moved at the same time counts as
  a new node. The one exception: a card you had moved or reworded, and the
  cards under it, in a file that a restart or `--once` run could not read,
  comes back with a new id. The same holds for a file a slow save left empty
  for a moment. Unchanged cards keep their ids.
- Give each folder its own `--out` file. A view written by another folder is
  replaced, and the command says so; two folders sharing one file overwrite
  each other.
- When the command creates `.roadraven/`, it puts a `.gitignore` in it, so the
  folder stays out of `git status`. A `.roadraven/` that was already there is
  left as it is: add the view to your own ignore rules if you need to.
- A file over 2.5 MB is not read, and a line over 1,000 characters is cut,
  except in `.json` and `.toml` files; the command says which file.
- **A plan file that cannot be read** (over 2.5 MB, not permitted, broken JSON,
  or in a Git merge conflict) is named by the command. While RoadRaven keeps
  running, the tree goes on showing what it last read of that file.
- **Nothing is carried across a restart**, nor with `--once`. A file that is too
  big or cannot be opened is left out. So is a conflicted JSON or YAML file, or
  one with the conflict in its front matter. A conflict in the body of a
  markdown file is shown as it stands, with the cards from both sides. The other
  files are read as usual, and a left-out file's cards come back once it can be
  read.
- RoadRaven keeps no copy of your plan files. Their text is in the view it
  writes (`.roadraven/`, or your `--out` file) and nowhere else on disk.
