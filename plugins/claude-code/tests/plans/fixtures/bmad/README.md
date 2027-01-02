# BMad fixtures

Trees made with BMad Method 7.3.0 installed (`bmad-method` from npm, December
2026; the tool's commit `2047f07`, which is the tag `v7.3.0` plus one test-only
commit). Each folder holds the plan files only, under `_bmad-output/`. The
tool itself (`_bmad/`, some megabytes of scripts and skills) is left out; only
`s4-custom-output-folder`, `ax06c-dotdot-inside` and `ax06f-absent` keep the
config files that say where their plan is.

`tool.json` holds what the tool says of each tree: the rows of
`python3 _bmad/method/scripts/tickets.py --project-root <tree> status`, run on
the tree with the tool installed, or the error it refuses the tree with. The
file is re-indented, because the commit hook formats every JSON file under
`plugins/`. `bmad.test.ts` expects those rows.

BMad writes a plan in two ways. Its script `tickets.py` writes entries
(`add`), ticket files (`pull`), result files (`mark`, `note`) and tracker
fields (`mirror`). The files of a program, initiative or epic, and the
`[[epic]]` and `[[initiative]]` tables, are written only by an AI session that
follows BMad's skill files. In the trees below those were written by hand
after BMad's templates, and the tool accepts them (`status` exits 0).

| Folder | What it is | How it was made |
|---|---|---|
| `a2-fresh-initiative` | a new initiative, nothing refined | the initiative file by hand |
| `a3-mid-sprint` | three epics, one ticket in every status | `add`, `pull`, `mark`, `note`; container files by hand |
| `a4-backlog-bug-spike` | an epic and the backlog: bug, spike, story | `add`, `pull`, `mark`; container files and two loose backlog files by hand |
| `a5-dependencies` | every form of `after` | `add`, `pull`, `mark`; container files and `[[epic]]` tables by hand |
| `a6-tracker` | a tracker store | `add`, `pull`, `mirror` with typed values (no tracker was contacted); container file and one result file's front matter by hand |
| `a7-program` | a program, two initiatives, an epic | `add`, `mark`; container files and tables by hand |
| `a8-upgraded-from-v6-not-migrated` | a BMad 6 project after the 7.3.0 installer ran, before `bmad migrate` | the four BMad 6 plan files by hand, in the shape of 6.12.4. The tool has no plan to list there |
| `c8-migrated-from-v6` | the same project after the migration | by hand, after the tool's `migration-1.toml`: the migration is done by an AI session and has no script. The backup folder's own `.gitignore` (`*`) is left out so that its files can be kept here |
| `c9-earlier-layout-refused` | tickets beside the epic file, the layout of the 7 preview | by hand; the tool refuses it |
| `p01-…` to `p20-…` (17 folders) | one question to the tool each: a wrong status word, two kinds of table, a missing or double id, a result file that names nothing, the order of unlisted files, a cycle | by hand, three to five small files each |
| `s2-sibling-initiative` | a parent initiative whose child lies beside it | container files and the `[[initiative]]` table by hand, the ticket with `add` |
| `s3-long-description` | an entry whose description is one line of over 1,300 characters | `add` |
| `s4-custom-output-folder` | the plan in `docs/plan/` | `output_folder` in `_bmad/custom/config.toml` by hand, the tickets with `add` |
| `s5-after-names-no-entry` | a ticket that waits for a row that is gone | two `add`s, then the first entry deleted by hand |
| `ar01-…` to `ar11-…` (7 folders) | trees the tool refuses as it loads them: two epics with one slug, `next_id` as text, `after` or `covers` that is not a list, an id or an `after` item written with a decimal point, a ticket file's `after` that is not a list | by hand, two to four small files each, by an independent tester of this reader; the tool's answers in `tool.json` are from a run on a copy of each |
| `ax06c-dotdot-inside`, `ax06f-absent` | `output_folder = "docs/../plans"`, and a config file with no `output_folder`, where the tool reads the plan from the project's own folder | by the same tester: the installer's `_bmad/config.toml` with that one line changed or removed, the plan files by hand |
| `s7-epic-after-not-table` | a listed epic whose `after` is a bare number | `ar01`'s files, the `[[epic]]` tables changed by hand |
| `s8-slug-before-id` | three listed epics: the second repeats a slug, the third an id | the same |

The BMad repository's own test files are not copied here.

## The sample

`samples/fixtures/plans/bmad` is the plan of a real run, and the test's main
tree. BMad 7.3.0 was installed into an empty project
(`npx bmad-method@7.3.0 install -m method -t claude-code -y --no-telemetry`,
then the `bmad` skill's setup script). An AI agent then followed BMad's own
skill files, the setup and the product owner, as a session would: a bike shop
from nothing, three epics, the stories of two of them built as real code with
tests, one story waiting for the shop owner, a bug and a spike in the backlog.
Every step that `tickets.py` has a command for went through it.

So: made with BMad 7.3.0 installed; plan files written by an AI agent
following BMad's own skill files, outside BMad's chat commands. The agent also
gave the product owner's answers, and ran inline the checks that the skills
hand to subagents. The tool ran offline, except that its first status check
fetched one file from BMad's repository before that was blocked.

`_bmad-output/` is byte for byte what that run left, and `_bmad/config.toml` is
the installer's. The code the run wrote is not kept. On that project the tool
says (`tickets.py status`, exit 0): 7 tickets, 3 done, 1 in review, 1 in
progress, 2 planned; backlog 2, 1 backlog and 1 planned. `tickets.py next`
lists Card payments as in progress, Receipt email and Order history as
blocked, and Email sign in as ready to refine.
