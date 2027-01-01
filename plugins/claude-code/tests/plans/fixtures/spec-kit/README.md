# spec-kit fixtures

Plan files of trees made with **specify-cli 1.5.1** (PyPI, 2026-12-15; the
same files as tag `v1.5.1`, commit 76b80b5f, of github/spec-kit), for
`tests/plans/spec-kit.test.ts`.

In each tree `specify init` and the tool's own scripts (`create-new-feature`,
`setup-plan`; bash in `a-bash` and `a-monorepo`, Python with the `lean` preset
in `a-py-custom`) made the project, the feature folders and
`.specify/feature.json`. The tool has an AI agent write `tasks.md`, so the task
files are written by hand after the `tasks-template.md` that release installs,
ticked `[X]` as its implement command does (`[x]` in the lean preset). The
tool's `check-prerequisites --require-tasks` accepts every feature here.

Kept: each `tasks.md`, and for `edge-states` a `plan.md` with two boxes (made
up: the tool's plan template has none). Not kept: what `specify init` installs
(scripts, templates, agent commands), `spec.md` and `plan.md`, which are copies
of the tool's templates, and `.specify/feature.json`, whose bytes are in the
test instead.

`truth.txt` is what the tool says of its tree: the current feature as its
`check-prerequisites --json --paths-only` prints it, then the tasks of each
feature as its rules define them (a `- [ ]` line is a task, `[X]` or `[x]`
done, a `## ` heading a phase). The tool has no command that lists tasks. Paths
in it are cut to start at the tree.

| Tree | What it covers |
|---|---|
| `a-bash` | Default layout: sequential, `--number` and `--timestamp` folders; all done, partly done and current, untouched, partly done and not current; a Convergence phase |
| `a-py-custom` | Feature folders the tool accepts outside the default: `docs/features/gift-cards` (the pointer names it), nested `specs/billing/002-invoices`, un-numbered `specs/store-locator`; file names with `__` |
| `a-monorepo` | Two projects in one repository, each with its own `.specify/` |
| `edge-states` | One task per checkbox mark; the tool writes only the first three |
