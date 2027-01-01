# See another tool's plan files in RoadRaven

If a repo already holds a plan written by spec-kit, GSD, BMAD, Task Master,
Backlog.md or plain markdown checklists, RoadRaven can show it as a tree that
follows those files. Nothing changes in how you work, and the plan files are
only read.

![Three plan files, from GSD, BMAD and a markdown checklist, each beside RoadRaven in a browser tab: a box is ticked in the file, and a moment later the matching card turns done](../screenshots/plan-readers/live.gif)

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

**Read:** `specs/<feature>/tasks.md`, and `.specify/feature.json` to know the current feature.

Each feature is a card, each phase heading with tasks a card under it, and each
checkbox a task. `[x]` is completed, `[~]` or `[/]` in progress, a struck-out
`[-]` cancelled. The first unticked task of the current feature shows as in
progress: the feature `feature.json` names, else the only partly ticked one.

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

**Not read:** whether a file that a passed report covers has changed since. The
tool hashes those files again and calls the report stale, and the phase
Executed; here the phase stays complete. Only a report that lists what it
covered and misses a plan or summary written later is taken as stale. Also not
read: completed todos, the `.phase-id` file of a phase folder, `state.json`,
requirements and research.

![Left: a GSD roadmap and state file for a bike shop. Right: the same plan in RoadRaven's browser tab, a tree with the Catalogue phase complete, Checkout in progress and Accounts planned](../screenshots/plan-readers/gsd.png)

### BMAD

**Read:** story files, `sprint-status.yaml` and epic files.

Epics hold stories, and a story file's task checkboxes are cards under its
story. The status comes from `sprint-status.yaml` and the story's `Status`
line; if they differ, the further-along one wins.

![Left: a BMAD sprint status file and a story for a bike shop. Right: the same plan in RoadRaven's browser tab, epics, stories and tasks coloured done, in progress and backlog](../screenshots/plan-readers/bmad.png)

### Task Master

**Read:** `.taskmaster/tasks/tasks.json` or `tasks/tasks.json`.

Tasks and their subtasks, grouped by tag when there are several. The status is
the word in the file; a pending task with a started or finished subtask shows
as in progress.

![Left: Task Master plan files for a bike shop. Right: the same plan as a tree in RoadRaven's browser tab, its cards coloured done, in progress and not started](../screenshots/plan-readers/task-master.png)

### Backlog.md

**Read:** the task, draft and milestone files under `backlog/`, and `config.yml`.

Milestones hold tasks, subtasks sit under their parent task, and acceptance
criteria are cards under their task. A task keeps its `status`, spelled as
`config.yml` lists it; a ticked criterion is done.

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
  feature you are on as in progress: the one `.specify/feature.json` names,
  else the only partly ticked one.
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
- A file over 2.5 MB is not read, and a line over 1,000 characters is cut; the
  command says which file.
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
