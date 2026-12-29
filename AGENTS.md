# AGENTS.md

Project guide for coding agents: [PROJECT.MD](PROJECT.MD) (stack, commands, verification, release). Read it first.

## Fallow

Fallow checks this repo for unused code, duplication, complexity and the architecture rules (which zone may import which). The config is `.fallowrc.json`.

Two gates fail when your change introduces a finding: unused code, duplication, complexity above the thresholds, or a broken architecture rule. Findings that were already there are reported and do not block.

- Commit: `.husky/pre-commit` runs `bunx fallow audit --staged --no-baseline --quiet`.
- Pull request: the `fallow` job in `.github/workflows/ci.yml` runs the same audit against the base branch. On a push to `master` it runs `bunx fallow` over the whole project.

Do not bypass a gate: no `git commit --no-verify`, no `fallow-ignore` comments. Fix the finding or split the work. A false positive is fixed in `.fallowrc.json`, with the reason next to the entry.

| When | Run |
|---|---|
| Before a commit or a pull request | `bunx fallow audit --base origin/master --no-baseline` |
| To see every finding in the project | `bunx fallow` |
| Before adding an import that crosses a zone (main process `src/bun`, renderer `src/mainview`, `shared`, `packages/core`, `plugins/*`) | `bunx fallow guard <files>` |
| After adding or moving imports | `bunx fallow architecture` |
| Before deleting code that fallow reports as unused | `bunx fallow dead-code --trace <file>:<export>` |
| To read what a rule means | `bunx fallow explain <rule>` |
| When planning a refactor: start from hotspots and cycles, not from each unused export | `bunx fallow health --hotspots --targets` |

Do not re-save `.fallow-baseline.json` (`--save-baseline`). It hides one known error, and a re-saved file would also hide new ones.
