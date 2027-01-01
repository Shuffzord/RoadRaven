# GSD test trees

Every folder here holds a `.planning` tree that GSD's own commands made, kept
as `planning` because this repository ignores `.planning/`, with `tool.json`
beside it: what `@opengsd/gsd-core` 1.26.0 (`gsd-tools.cjs`, Node
24) answered for that tree on 2027-01-01. The tests compare the reader with
`tool.json`, never with what the reader printed.

`tool.json` holds, per phase, the name and plan count of `roadmap analyze`,
the status word of `progress json` (the ladder's word where `progress` does
not list the phase), and the plans of `phase-plan-index`; and the titles of
`list-todos` and `list-seeds`. For a4 the commands ran once per workstream
(`--ws`). `reports` (a2r, a10) is the status of `verification status <phase
folder>` for each archived phase folder; for a2r it was asked with both
roadmap files taken away, as the test reads the tree. The tool lists no phase
of a10's archived workstream, so a10 has `reports` only.

| Tree | Made with | What it holds |
|---|---|---|
| a1-core-sequential | gsd-core 1.26.0 | plain numbered phases, an inserted phase, backlog, quick tasks, a todo, a seed |
| a2r-core-milestones-renumbered | gsd-core 1.26.0 | a shipped milestone archived by `milestone complete`, phase numbers starting again at 1 |
| a3-core-states | gsd-core 1.26.0 | one phase per state of the tool's ladder; superseded, blocked and halted plans; nested `plans/` |
| a4-core-workstreams | gsd-core 1.26.0 | `workstream create`: the plan moved under `default`, away from where its passed report says its files are; a second workstream beside it |
| a5-core-bracket | gsd-core 1.26.0 | `roadmap upgrade --convention bracket --apply`, then `phase add` |
| a6b-core-project-code-long | gsd-core 1.26.0 | `config-set project_code TRAILLOG_2` |
| a7-core-custom-ids | gsd-core 1.26.0 | `phase_naming: custom`, `phase add --id` |
| a8-core-milestone-prefixed | gsd-core 1.26.0 | `phase_id_convention: milestone-prefixed` |
| a9-core-more | gsd-core 1.26.0 | a verified phase before `phase complete`; a superseded plan before the one in progress; plan files under other names |
| a10-core-workstream-archived | gsd-core 1.26.0 | two verified phases, `workstream create`, phase 1 verified again in `workstreams/default`, then `workstream complete default`: archived as `milestones/ws-default-2027-01-01` |
| l1-cc-sequential | get-shit-done-cc 1.42.3 | the previous release's tree, which ticks a phase without a verification report |

In each tree the tool wrote `config.json`, the phase folders, every phase it
added or inserted, every `SUMMARY.md`, the roadmap's ticks, counts and
Progress rows, and `STATE.md` after its first version. Written by hand,
because GSD has an AI write them, each after the tool's template and accepted
by its `verify plan-structure`, `frontmatter validate --schema plan` and
`verification status`: the first `ROADMAP.md` and `STATE.md`, the `PLAN.md`
files (in a8 the tool's `template fill plan` wrote them), the `Plans:` lists,
and the `VERIFICATION.md` files with the tool's own `verification fingerprint`.
Hand steps on top: in a3 and a9 some plan files were renamed to other names
the tool's scanner counts, and `status` keys were set with the tool's
`frontmatter set`; in a2r the roadmap was regrouped by milestone after
`milestone complete`; in a8 the first roadmap carries the `Phase M-NN` ids.

Only the markdown files and `config.json` are kept (`config.json` re-indented
by biome, nothing else changed). The tool's `state.json`, its per-machine
`milestone.lock` and `.phase-id` files, and the projects' source files are
left out, so the tool itself would call the passed reports here stale.
