# See another tool's plan files in RoadRaven

If a repo already holds a plan written by spec-kit, GSD, BMAD, Task Master,
Backlog.md or plain markdown checklists, RoadRaven can show it as a tree that
follows those files. Nothing changes in how you work, and the plan files are
only read.

Without the desktop app, run RoadRaven in your project folder:

```bash
npx @roadraven/mcp
```

It finds the plan files, opens them as a tree in a browser tab, and follows
them. If you last had another roadmap of this folder open, that one comes back
instead: open `.roadraven/plans.roadmap.json` from the File menu.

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

## What is read

| Tool | Files |
|---|---|
| spec-kit | `specs/<feature>/tasks.md` |
| GSD | `.planning/` (roadmap, state, plans and summaries) |
| BMAD | story files, `sprint-status.yaml`, epics |
| Task Master | `.taskmaster/tasks/tasks.json`, `tasks/tasks.json` |
| Backlog.md | `backlog/` task files and `config.yml` |
| Checklists | `TODO.md`, `PLAN.md`, `ROADMAP.md` and other markdown with checkboxes |

A checklist file shows once it has at least one checkbox or status mark;
headings and plain bullets alone do not count.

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
- A node keeps its id when its line is moved, ticked or reworded. A line that is
  rewritten beyond recognition and moved at the same time counts as a new node.
- When the command creates `.roadraven/`, it puts a `.gitignore` in it, so the
  folder stays out of `git status`. A `.roadraven/` that was already there is
  left as it is: add the view to your own ignore rules if you need to.
- A file over 2.5 MB is not read, and a line over 1,000 characters is cut; the
  command says which file.
- A file that grows past the limit while RoadRaven is running keeps showing
  what it last said.
- After a restart RoadRaven no longer has that text. It keeps the items the file
  held, as the last view showed them, and reads everything else afresh. Not
  everything a file says is an item, so some is lost until the file is readable
  again: statuses from a file that only reports them (GSD `STATE.md` and
  summaries, BMAD `sprint-status.yaml`, Backlog.md `config.yml`), a plan's name
  taken only from the GSD roadmap, and the status of a group that is worked out
  from its items. If there is no earlier view, the file's items are left out.
