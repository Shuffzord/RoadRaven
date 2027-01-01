# Node checks and proof

A node can carry a **check**. RoadRaven refuses to move that node to a status
of the `done` category until the check has passed for the current commit, shows
the proof on the card, and flags a done node whose proof has gone stale.

New to checks? [A true story, and one to try](node-checks.md) is the quick way in.
This page is both the reference and the threat model of the part that runs
commands.

## The check

`node.check` holds one or more conditions; all of them must hold.

| Key | Holds when |
|---|---|
| `run` (argv array), with optional `cwd` and `timeoutSec` | The command exits with 0. No shell: `["bun", "run", "test"]`, not `"bun run test"`. |
| `files.changed` | For every pattern, at least one matching file changed since the node was started. |
| `files.unchanged` | No file matching any pattern changed since the node was started. A pattern that matches no file fails. |
| `landedOn` | The current commit is on that branch, for example `origin/main`. |
| `pr` | The node's linked pull request is `merged` into the current commit, or has `checks-passed` for it. Uses the `gh` command. |

A `check` in a roadmap file that is not an object with one of these keys, such as
`"check": "manual"`, belongs to something else: it guards nothing and is kept as
it is.

Patterns are git's: `*`, `**`, `?` and `[abc]`, from the project folder. Braces
and a leading `!` are refused.

When work starts, on the node itself or on a task its check guards, the app
writes `check.locked` and `check.base`, the commit it is at then. File and pull
request conditions count from there. It also notes in `check.startedUnder` on
which nodes below work began, so that setting one back to an open status, or
deleting it and making it again, does not take it out of the check.

Agents set a check with `createNode` or `updateNodes` and run it with
`checkNode`. **Once work on the node has started, no agent can change or remove
its check,** and no agent can delete the node: only you can, in the side panel.
Before that a plan can still be corrected. Nor can an agent take a task that has
started out from under its check, by moving it or by giving it a check of its
own, whatever its status is now; move a started node with a check away from a node that has to wait for it;
or save another roadmap over a file whose checks are in force.

## What a move to done needs

- The node's own check, or without one the check of its nearest ancestor that
  has one. So one check on a phase guards the tasks under it. A `uat` node
  without a check of its own is exempt: there, you are the check.
- Every check below the node. A stage or a goal cannot be done while a check
  under it has not passed for the current commit.

A node with no check above, on or below it behaves as it did before. In a
roadmap that uses checks, its card then says **Done, not checked**. A done node
whose guard has not passed says **Done without proof**, however it got there.

For an agent the rule is about the result, not the tool: no write may leave a
done node whose checks have not passed. So it cannot move a finished node under
an unproven check, put one under a finished node, or turn a guarded node into a
`uat` one.

A phase that is done does not vouch for work finished under it later, whether
its check passed or you accepted it. The phase goes back to an active status
first, and then its whole check has to hold again.

An agent's move is refused with `proof_required`, and the reason. You can
always overrule: the app asks, and the card then says **Accepted by you**, not
that it passed.

### When a protected test was wrong

A file that `files.unchanged` protects can turn out to be wrong after work has
started. Correcting it makes the check fail, and git cannot say whether the
change was a correction or an excuse. So `checkNode` names the files
(`changedFiles`) and returns the question to the orchestrator, the agent that
planned the work. The agent that did the work is told to stop and report.

The orchestrator compares the change with what you asked for. If it is right, it
answers `checkNode({ nodeId, correction: "<why the old version was wrong>" })`.
The app then notes the commit, the files and the reason in `check.corrections`,
and `files.unchanged` counts from that commit. The answer covers nothing else:

- every other condition still has to hold, so the corrected tests must pass;
- it is about the change `checkNode` asked about, at that commit. A later one,
  also one made between the question and the answer, asks again.

A node that is done does not have to hold in full again: later changes are other
nodes' work. Its command has to keep passing, and when later work changes or
deletes a protected file it was proven with, the orchestrator gets the question
again. Files that came later do not count.

The card says **Tests corrected by an agent**, and the side panel shows each
correction. If you disagree, have the old test restored and the node reopened.

## Which folder, which commit

- The project is the git repository that holds the roadmap file, or the folder
  you picked in the side panel for a roadmap kept elsewhere.
- If the node's `git.branch` is checked out in a worktree of that repository,
  the check runs there. If the branch exists, is checked out nowhere and is not
  merged, the check is unavailable: its result would belong to other work.
- The working tree must be clean (the roadmap's own files do not count).
  A result on uncommitted changes belongs to no commit, and with several agents
  in one tree it may belong to somebody else's half-finished edit.
  The same goes for a pass that is there already: with uncommitted changes it
  finishes nothing. The card keeps naming the commit it was proven at.
- `HEAD` and the tree are compared before and after the run. If either moved,
  the result is thrown away.
- Checks in one worktree run one at a time. The same command for several nodes
  at the same commit runs once.
- The commit must not be older than the one the node was started at. File and
  pull request conditions need it to build on that one.
- A proof is stale when the project's content differs from the commit it was
  taken at. Commits that only touch the roadmap file do not make it stale.

## Browser mode and plan views

- **Browser mode** (`npx @roadraven/mcp`, no desktop app) works the same way:
  the host runs and judges the checks, and the tab shows them and asks you.
- **A view of another tool's plan files** (what `roadraven-mcp plans` writes,
  told by the `planView` mark on its root and not by its folder) takes no
  checks. An agent's edit to it is refused with `plan_view_read_only`, and
  status events for it are dropped: only the plan files say what is done there.
  A ticked box is shown as the tool wrote it, without a proof line. To work with
  checks, plan in a roadmap of your own, which may lie in `.roadraven` too.
  Writing the mark on such a roadmap takes no check out of force.

## Threat model

### What is new

Before this feature nothing a socket client sent was ever executed. Now a node
can name a command. The Event API socket is bound to localhost and has no
authentication, and a roadmap file can come from anyone (a cloned repository, a
download). So a command in a node is untrusted input.

### Who we defend against

| Actor | Can do | Must not get |
|---|---|---|
| Agent that is wrong or in a hurry | Call every tool, commit, edit files | A done node without a passing check |
| Any local process, through the socket | Send any frame | Code execution; a done node without proof |
| A web page in the user's browser | Open a WebSocket to localhost | Anything at all from the check tools |
| Author of a roadmap file or repository | Choose every byte of both | Code execution because you opened a file |

### What we do not defend against

- **A process running as you that edits the app's own data or your files.** It
  can already run anything you can. Proofs and approvals are kept out of the
  roadmap file and the project so that this takes a deliberate attack on
  RoadRaven's data folder, not a careless edit.
- **A command you approved.** Approving `bun run test` trusts the project's
  own scripts and tests, exactly as running it in your terminal does. An agent
  that can edit the tests can weaken them; add `files.unchanged` for tests that
  must not move.
- **A repository rewired on purpose.** The app switches off what it knows of in
  a repository's own git settings. Someone with a shell can still make git see
  another project than the commit holds: a filter used once, a sparse checkout
  without the failing test, a hand-made `origin/main`, ignored file modes, a file
  swapped while the command runs and put back; on Windows also a change that
  keeps a file's size and has its old time set back. Run what matters in CI too,
  and ask for it with `pr: "checks-passed"`.
- **An orchestrator that excuses its own test.** It wrote the tests, and it
  decides when one was wrong. It can be mistaken, and RoadRaven cannot tell it
  from its sub-agents, which use the same connection: that only it answers is an
  instruction, not a lock. The card and the event log show every correction.
- **A new task with a check of its own.** It counts instead of its phase's, so
  an agent can plan a task with a weak one. The card shows it, and the phase
  still needs its own check.
- **Editing the roadmap file to remove a check.** Whoever can write the plan
  can rewrite the plan. Setting a node done in the file is caught (it shows as
  done without proof, or as accepted if you had accepted it before); deleting its
  check there is visible only in the diff.
- **Pointing a node at other work.** `git.branch` and `git.pr` are the agent's to
  set. A check then runs, honestly, on that branch or pull request; the card
  names it. Use `landedOn` when it matters where the work ended up.
- **A `uat` node set done by an agent.** The tool call looks the same as yours
  from the Claude Code pane.
- **What a link points to.** `files.unchanged` on a symbolic link watches the
  link. Name the folder it leads to as well.
- **Files that git ignores.** They are not part of the commit and do not make
  the tree dirty, so a check may pass because of one.
- **A compromised app window.** The question is shown in the app's own window,
  not in a native one, which can fall behind it and then holds up the whole app
  and every agent. Code that already runs inside that window could answer for
  you. It has other ways to run things, so this gives it nothing new.
- **Whoever holds the browser-mode address.** Its token opens a tab, and a tab
  can allow a command. It is in `event-api.json` in the data folder, readable by
  you alone, so an agent with a shell that goes looking for it can pose as your
  tab. The desktop app has no such address.

### Rules

1. **Nothing runs until you approve it.** The unit is the exact argv, the exact
   folder within the project and the project itself. No patterns, no prefixes.
   The same command in another project needs its own approval.
2. **You approve what you were shown.** The main process writes the question and
   keeps what it covers. A yes names that question by an id that works once, so
   nothing else can be stored with it. The question starts on "Don't allow".
   No socket tool can ask or answer it.
3. **No shell, ever.** argv goes to the operating system as is. Arguments with
   control, bidirectional or invisible characters are refused when the check is
   written, so what you read is what runs.
4. **A project cannot swap the program.** Programs are looked up in the absolute
   folders of `PATH`, never in the project and never in a `node_modules/.bin`,
   which `npx` puts there. One that is not there does not start: Windows
   itself would look in the project next. Library preload variables are dropped
   (the app's own launcher sets one with a relative path). So write
   `["npx", "vitest", "run"]` or a script, not `["vitest", "run"]`.
5. **Before a project is approved, git is only asked where it is.** `git status`
   and `git diff` can start programs named in a repository's own config, so they
   wait for the approval. After it, hooks, fsmonitor, external diff and the
   repository's own clean and smudge filters stay off, and replaced commits and
   looser file comparison are not honoured. Filters from your own git
   config (git lfs) work.
6. **The app picks the folder.** Only worktrees registered in the approved
   repository count. `cwd` is relative and is resolved through symlinks; one
   that leaves the worktree is refused.
7. **Proofs are written only by the app,** in its data folder (`checks.json`,
   readable by you alone), and are bound to project, roadmap file, node, the exact check and
   the commit. Nothing in a roadmap file or a message is read as proof.
8. **Every way to done goes through the same gate:** the agent tools, the raw
   event path, and the event log replayed on load. Agent writes
   take turns, and one is applied only to the very revision that was judged; if
   the roadmap changed meanwhile, the gate looks again.
9. **Requests that carry a browser `Origin` get no check tools.**
10. **It fails closed.** Unreadable approvals mean nothing is approved. No git,
   no commit, a dirty tree, a timeout or a killed command mean no proof.
11. **Bounded.** One run at a time per worktree, at most 100 checks per request, 10 minutes by default and 60
    at most, the whole process group is killed at the deadline, and only the end
    of the output is kept. A program that detaches itself from its group outlives
    the check.

To take an approval back, delete the project's entry in `checks.json`, or the
whole file: then every check asks again.
