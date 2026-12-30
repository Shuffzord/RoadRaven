# See another tool's plan files in RoadRaven

If a repo already holds a plan written by spec-kit, GSD, BMAD, Task Master,
Backlog.md or plain markdown checklists, RoadRaven can show it as a tree that
follows those files. Nothing changes in how you work, and the plan files are
only read.

```bash
# from a RoadRaven checkout
bun run plugins/claude-code/src/index.ts plans /path/to/project
```

Open `/path/to/project/.roadraven/plans.roadmap.json` in RoadRaven (File >
Open, once). Leave the command running: when a plan file changes, the tree
updates.

| Option | Effect |
|---|---|
| `--once` | Write the roadmap and exit |
| `--out <file>` | Write it somewhere else |

## What is read

| Tool | Files |
|---|---|
| spec-kit | `specs/<feature>/tasks.md` |
| GSD | `.planning/` (roadmap, state, plans and summaries) |
| BMAD | story files, `sprint-status.yaml`, epics |
| Task Master | `.taskmaster/tasks/tasks.json`, `tasks/tasks.json` |
| Backlog.md | `backlog/` task files and `config.yml` |
| Checklists | `TODO.md`, `PLAN.md`, `ROADMAP.md` and other markdown with checkboxes |

## Things to know

- The tree is a view. An edit you make to it in RoadRaven is overwritten the
  next time a plan file changes; edit the plan file instead.
- Statuses keep the tool's own names. A checkbox has only two states, so "in
  progress" is shown only where the files say it: a partly ticked group, or a
  tool's "current item" file.
- A node keeps its id when its line is moved, ticked or reworded. A line that is
  rewritten beyond recognition and moved at the same time counts as a new node.
- `.roadraven/` holds its own `.gitignore`, so it never shows up in `git status`.
