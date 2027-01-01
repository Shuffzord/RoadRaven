# Backlog.md fixtures

Trees that Backlog.md 2.1.1 wrote (`backlog.md` from npm, tag `v2.1.1`; the
command is `backlog`). Each was made in an empty `git init` folder with the
command only. The tool ran offline, with `remote_operations: false`. The `.git`
folder is left out; the tool lists these copies the same.

Four trees were edited by hand afterwards: one line of a config, and files
changed to probe one thing each. Those edits are listed below, with what the
tool then lists. `backlog.test.ts` expects what the tool lists.

Every project starts with

```bash
backlog init "<name>" --defaults --no-agent-instructions --include-remote false
backlog config set remoteOperations false
```

| Folder | Made with | Edited by hand |
|---|---|---|
| `a1-default` | `milestone add`, `milestone archive`, `task create` (with `-m`, `-p`, `--ac`, `--dod`, `--priority`, `--ordinal`, `--draft`), `task edit` (`--check-ac`, `-s`), `task archive`, `task demote`, `draft promote`, `draft archive`, `doc create`, `decision create` | no |
| `a2-custom` | `init` with `--backlog-dir planning/board --config-location root --task-prefix back --zero-padded-ids 3`, then commands as above, a finished and an archived milestone, a document in the docs subfolder `tasks` | the status list in `backlog.config.yml`: 2.1.1 has no command that sets it. `backlog config list` then prints the list and `task create -s Verified` accepts it |
| `a3-workspace` | a workspace with two projects: `backlog --project web ...`, `backlog --project api ...` (`api` keeps its files in `.backlog/` with the prefix `api`), then `milestone add Launch --link web,api` | no |
| `e1-edges` | `milestone add` twice, `task create` 18 times (one with `-p task-1`), `task edit --ac`, `--check-ac` | yes, see below |
| `e4-odd-files` | `init` with `--task-prefix back`, a task and a subtask | yes, see below |
| `e6-criteria` | five tasks with `--ac`, `task edit --check-ac`, `task archive` | yes, see below |

## What the tool lists

`a1-default`, `backlog task list --plain` (the order is the tool's: `ordinal`,
then priority, then id, under each status):

```
To Do:
  TASK-5 - Customer accounts
  TASK-4 - Stock warnings
  [HIGH] [feature] TASK-3 - Card payments (due 2027-03-01)
  TASK-2.1 - Basket badge in the header (ac: 0/1)
  TASK-2.1.1 - Badge animation
  TASK-6 - Gift vouchers
  TASK-7 - Wish list: save for later
  TASK-11 - Loyalty points

In Progress:
  [MEDIUM] TASK-2 - Basket (ac: 2/3)
  TASK-2.2 - Empty basket message

Done:
  [HIGH] TASK-1 - Bike listing page (ac: 2/2)
  TASK-12 - Bell stock (ac: 0/1)
```

`task list --completed` has TASK-8, `draft list` has DRAFT-1, DRAFT-3 and
DRAFT-4. TASK-9 and TASK-10 are archived, and so is the milestone "Old idea".

`a2-custom`: `statuses` is `["Backlog", "Doing", "In Review", "Done",
"Verified"]`. `backlog milestone list --show-completed --plain`:

```
Active milestones (1):
  m-0: Trail map v1 (1/5 done, due 2027-04-01)

Completed milestones (1):
  m-1: Race weekend (1/1 done)
```

Only the task in "Verified" counts as done in `m-0`; the task in "Done" does
not.

`a3-workspace`, `backlog workspace list` names `.`, `web`, `api` in that
order, and `backlog milestone list --plain`:

```
Active milestones (1):
  [.] m-0: Launch (0/2 done)
    [web] m-0: Launch (0/2 done)
    [api] m-0: Launch (0/0 done)
```

## Hand edits

`e1-edges`:

- `tasks/notes.md` (no front matter) and `tasks/retro - 2027.md` (front
  matter) added: in no list of the tool.
- `task-3`, `task-4`, `task-5`: `parent_task_id` set to `1`, `task-1`,
  `TASK-01`. `backlog task list -p task-1` lists TASK-1.1, TASK-3, TASK-4,
  TASK-5.
- `task-6` to `task-9`: `milestone` set to `Alpha` (a title), `1`, `M-01`,
  `Gamma` (no such file); `task-1.1`, whose parent is in `m-0`, set to `m-1`.
  `backlog milestone list`: `m-0: Alpha (0/2 done)`, `m-1: Beta (0/3 done)`,
  `Gamma: Gamma (0/1 done)`; `task list -m m-1` lists TASK-1.1, TASK-7,
  TASK-8.
- `task-10` status `done`, `task-11` status `Blocked` (not in the config),
  `task-12` status line removed. `task list` has the sections To Do, In
  Progress, Done (TASK-10), Blocked (TASK-11), No Status (TASK-12).
- `task-14`: a criteria section without markers holding `- [ ]`, `- [x]`,
  `- [X]`, `* [x]`: `(ac: 1/2)`. `task-15`: inside the markers a `#1` item, an
  item without a number and `[X] #3`: `(ac: 2/2)`.
- `task-16` rewritten with a byte order mark and CRLF line endings: listed as
  any other. This repository stores it with LF line endings.
- The finished `task-17` moved by hand to `archive/tasks/`, where 1.x left
  finished tasks: only in `task list --archived`.

`e4-odd-files`: `tasks/task-5 - Old-prefix-file.md` (prefix `task` where
`task_prefix` is `back`) is in no list. `docs/tasks/doc-1 -
Old-style-doc-name.md` is in `doc list` only. `back-32 - Broken.md` (front
matter never closed) is reported as a file that cannot be read. `back-30`
(no front matter) and `back-31` (no id) are listed by the tool as one task
without an id, "TASK- - Has no id", with a duplicate-id warning.

`e6-criteria`, `backlog task list --plain` and `task list --completed --plain`:

```
To Do:
  TASK-1 - Marker named in prose (ac: 1/3)
  TASK-2 - Block inside the description
  TASK-3 - Indented and odd items (ac: 1/2)
  TASK-4 - Second line and no number (ac: 1/3)

No Status:
  TASK-5 - Finished then status removed (ac: 1/1)
```

- `task-1`: not edited; its description, given with `-d`, names both markers.
- `task-2`: the criteria block moved inside the description's block.
- `task-3`: a criteria section without markers added: ` - [x]` (indented),
  `- [X]`, `* [x]`, `- [ ]`, `- [x]`. The tool shows the last two.
- `task-4`: a second, indented line added under the first criterion, and an
  item without a number. The tool shows "Only this line", "no number inside
  the markers", "Numbered second".
- `task-5` (in `completed/`): the status line removed.

## The sample

`samples/fixtures/plans/backlog` is made the same way and is byte for byte
what 2.1.1 wrote; `backlog task list`, `milestone list`, `draft list` and
`doctor` read it without changing a file. To make it again, in an empty
`git init` folder:

```bash
backlog init "Bike shop" --defaults --no-agent-instructions --include-remote false
backlog config set remoteOperations false
backlog milestone add "Spring launch" -d "Open the web shop for the season"
backlog milestone add "Summer"
backlog task create "Bike listing page" -d "Show every bike in stock with a photo and a price" \
  -m "Spring launch" --ac "Shows every bike in stock" --ac "Filters by frame size"
backlog task edit 1 --check-ac 1,2
backlog task edit 1 -s Done
backlog task create "Basket" -d "Add bikes to a basket and see the total" -m "Spring launch" -s Done
backlog task create "Card payments" -d "Take card payments at the checkout" -m "Spring launch" \
  -s "In Progress" --dep task-2 --ac "Takes a test payment" --ac "Explains a declined card" \
  --ac "Emails a receipt"
backlog task edit 3 --check-ac 1
backlog task create "Stock warnings" -d "Warn the shop when a bike is nearly sold out" -m "Spring launch"
backlog task create "Customer accounts" -d "Let a customer sign in and see past orders" -m "Summer" \
  --ac "Signs in by email link" --ac "Lists past orders"
backlog task create "Gift vouchers" -d "Sell and redeem gift vouchers" -m "Summer"
backlog task create "Repair bookings" -d "Book a repair slot online" --draft
```

The dates, revisions and creation keys in the files are those of that run.
