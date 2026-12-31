# Checks: what a phase needs before it is done

A node's `check` holds conditions the app verifies itself, on the current
commit. Until they hold it refuses a done status with `proof_required`, for
you, your sub-agents and any other agent. A check on a phase also guards the
tasks under it, and a parent cannot be done before every check below it passed.

## Write the acceptance tests first

A check is only as good as its command. The project's own test suite is
usually green before the work starts, so on its own it proves nothing about
the phase.

1. List every requirement of the phase from the human's words, edge cases and
   error cases included. One the request states is one the tests cover.
2. Before the brief, write tests for all of them in files of their own, one
   per phase. Run them: they must fail now, for the reason you expect.
3. Commit them, and tell the sub-agent they exist and must not be edited.
4. Give the phase its check in `createNode()` or `updateNodes()`:

```
check: {
  run: ["npm", "test"],            one command, no shell; an argv array
  cwd: "server",                   a folder in the project, if needed
  files: { unchanged: ["test/acceptance/**"] }
}
```

- `run` should cover the acceptance tests **and** the existing suite. For
  several commands, use the project's own script that runs them all.
  Name a tool of the project through its runner: `["npx", "vitest", "run"]`.
- `files.changed` and `files.unchanged` take glob patterns and count from the
  commit at which the phase first left its open status.
- `landedOn: "origin/main"` needs the commit to be on that branch;
  `pr: "merged"` or `"checks-passed"` reads the linked pull request.

**Set all checks while you plan,** then tell the human once: "RoadRaven asks
you to allow N commands (bottom right, *checks need your OK*)". Nothing runs
before that. Once a phase has started you cannot change or remove its check; if
one is wrong, tell the human what to correct. If checks cannot run at all, say
so to the human; do not leave them out and call the work done.

## Run it

Commit first: a check needs a clean working tree, since its proof belongs to
that commit. When agents work at the same time, give each phase its own branch
and `git worktree`, and set `git.branch` on its node; the check then runs there.

`checkNode({ nodeId })` answers `mayBeDone` and the state of each check:

- **failed:** read the output and send the phase back as a fix round. Never
  weaken a test to make it pass.
- **running:** call it again. **stale:** the project changed since; run again.
- **needs-approval, unavailable:** tell the human what the reason says, and
  set the phase waiting only if nothing else can go on.

Finish the tasks under a phase before the phase, or in the same `updateNodes()`
call: a phase that is done does not cover work finished under it later.

A passing check does not end your review: a requirement no test covers is
still yours to verify. Where no command can judge, use a `uat` child.
