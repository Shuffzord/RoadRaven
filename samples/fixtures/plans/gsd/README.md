# GSD sample: bike shop

Made on 2027-01-01 with `@opengsd/gsd-core` 1.26.0, by running its own
`gsd-tools` commands. In this folder that release reports Catalogue as
Complete, Checkout as In Progress and Accounts as Planned, its
`verification status` for phase 1 is `passed` and its `validate health` is
`healthy`.

Written by the tool: `config.json`, `state.json`, the phase folders, every
`SUMMARY.md` (`template fill summary`, left as the tool's unfilled template),
and in `ROADMAP.md` and `STATE.md` everything that changed after the first
version: the ticks, the plan counts, the Progress table, the position.

Written by hand, because GSD has an AI write them, each after the tool's own
template: `PROJECT.md`, the first `ROADMAP.md` and `STATE.md`, the five
`PLAN.md` files with their `Plans:` lists in the roadmap, and
`01-VERIFICATION.md`, whose `covered_files` and `covered_digest` are the
tool's `verification fingerprint`. The tool's `verify plan-structure` and
`frontmatter validate --schema plan` accept every plan.

`data/spring-range.csv` is the one file the verification report covers. Change
it, or a plan or summary of phase 1, and the tool calls the report stale.
`.planning/milestone.lock`, which the tool keeps per machine, is left out.
