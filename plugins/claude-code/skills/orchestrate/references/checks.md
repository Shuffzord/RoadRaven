# Checks: what a phase needs before it is done

The app verifies a node's `check` itself, on the current commit. Until it holds,
a done status is refused with `proof_required`, for every agent. A check on a
phase also guards the tasks under it: finish those first, or in the same call. A
parent waits for every check below it.

## Which phases get one

You decide, phase by phase. What the human said in the request goes first: "no
checks", or "check the payment phase". Otherwise weigh what a check gives
against what it costs: the human one approval per command, an agent the time to
write the tests.

- **Worth it** where being finished matters and a command can tell: code that
  has tests or can have them, a merge that must have happened, files that must
  stay as they are.
- **Not worth it** where no command can judge: exploring, writing, a decision.
  What a human has to judge is a `uat` child.

## Write the acceptance tests first

A check is only as good as its command. The project's own test suite is
usually green before the work starts, so on its own it proves nothing about
the phase.

1. List every requirement of the phase from the human's words, edge cases and
   error cases included. One the request states is one the tests cover.
2. Before the brief, write tests for all of them in files of their own, one
   per phase. Run them: they must fail now, for the reason you expect.
3. Check every expected value against the request and today's behaviour.
4. Commit them, and tell the sub-agent they exist and must not be edited.
5. Give the phase its check in `createNode()` or `updateNodes()`:

```
check: {
  run: ["npm", "test"],            one command, no shell; an argv array
  cwd: "server",                   a folder in the project, if needed
  files: { unchanged: ["test/acceptance/**"] }
}
```

- `run` should cover the acceptance tests **and** the existing suite, through
  a script of the project (`npm test`) or `npx`, which find its own tools.
- `files.changed` and `files.unchanged` take glob patterns and count from the
  commit at which the phase first left its open status.
- `landedOn: "origin/main"` needs the commit to be on that branch;
  `pr: "merged"` or `"checks-passed"` reads the linked pull request.

**Set all checks while you plan,** then tell the human once: "RoadRaven asks
you to allow N commands (bottom right, *checks need your OK*)". Nothing runs
before that. If the checks you chose cannot run, tell the human; do not drop
them silently.
Once a phase has started you cannot change its check.

## Run it

Commit first: a check needs a clean working tree, since its proof belongs to
that commit. When agents work at the same time, give each phase its own branch
and `git worktree`, and set `git.branch` on its node; the check then runs there.

`checkNode({ nodeId })` answers `mayBeDone` and the state of each check:

- **failed:** send the phase back as a fix round. Never weaken a test to pass.
- **failed, with `changedFiles`:** a protected test changed, and you decide.
  If it contradicted the human's words or today's behaviour, correct it in its
  own commit and answer `checkNode({ nodeId, correction: "<why it was wrong>" })`;
  the card tells the human. Else restore it. In doubt, ask the human.
- **running:** call it again. **stale:** the project changed since; run again.
- **needs-approval, unavailable:** tell the human the reason; set the phase
  waiting only if nothing else can go on.

A passing check does not end your review: a requirement no test covers is
still yours to verify. Where no command can judge, use a `uat` child.
