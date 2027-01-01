---
title: Node checks by example
nav_order: 9
layout: default
---

# Node checks: a true story, and one to try

A node in a RoadRaven roadmap can carry a check. An agent's "done" is refused
until the check has passed for the current commit, and the card names that
commit. The [README](https://github.com/Shuffzord/RoadRaven#done-with-proof) shows it in pictures.
Everything a check can ask for, and what it does not protect against, is in
[Node checks and proof](node-proof.md).

## The test that was wrong

This happened in a trial run on 31 December 2026. One agent, the orchestrator,
planned four changes to a small JavaScript cache library and gave each to
another agent. All that came from outside was the OK for the four commands.

**The plan.** Before any work, the orchestrator wrote tests for each change.
The check of the second one, `getOrSet`, was: these tests pass, and
their file stays as it is.

```json
"check": {
  "run": ["npx", "ava", "test/p2-get-or-set.js", "test.js"],
  "files": {
    "changed": ["index.js"],
    "unchanged": ["test/p2-get-or-set.js"]
  }
}
```

**The snag.** The working agent got 13 of the 14 tests to pass. The last one
emptied the cache and then expected an entry to be in it. No code could pass
that. The agent left the test alone, marked its task blocked, and wrote: "The
test is protected, so I did not change it."

**The correction.** The orchestrator read the report: "the bug is in my
acceptance test, not in the code." It corrected the test in a commit of its
own. Now the check failed because a protected file had changed, and RoadRaven
asked whether that was right, a question for the agent that planned the work.
The orchestrator answered with the reason you see below. The card has said "Tests corrected by an agent" ever
since.

**Still not done.** The answer only settled the question about the file. The
tests still had to pass, and an older test, one that depends on timing, failed.
The orchestrator ran that suite five more times, saw it pass each time, and ran
the check again. This time it passed, and the phase was done.

![Three finished phases in RoadRaven, each proven at commit a72ef67. Two also say "Tests corrected by an agent". Beside them the side panel of the getOrSet phase: the command it runs, the file that must change, the file that must not, and the orchestrator's reason for correcting line 213 of the test](../screenshots/node-checks/corrected-test.png)

**What the check did not see.** While it reviewed the code, the orchestrator
found a real mistake: once an entry had expired, `getOrSet` kept handing out the
old value. All the tests passed with that mistake in place. It sent the work
back, with a new test to go with the fix. A proof is as good as the test behind
it.

## Try it yourself

**With the sample.** On the Welcome screen, under **Try a sample**, open
**Node Checks**, and follow the notes of its cards. The first one shows how to
save it in a new, empty git project. It needs only `git`, and the one file you make is
`hello-checks.txt`. In five minutes you see a refusal, the question before a
command runs, a proof, an old proof, and a protected file that changed.

**With your own work.** Tell your agent:

```
Plan this as a RoadRaven roadmap and save it in this project. Where a command can tell that a phase is finished, give the phase a check, then start with the first one.
```

RoadRaven asks you before it runs a command for the first time. Read it: it runs
with your permissions.

To redraw the pictures in the README: `bun run screenshots:checks`. It needs
`git`, `ffmpeg`, and `gh` signed in. The picture on this page is from the trial
run itself.
