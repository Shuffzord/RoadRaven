---
name: orchestrate
description: Plans a multi-step piece of work as a live roadmap tree in the RoadRaven desktop app and runs it phase by phase with sub-agents. Breaks the request into a root, phases and tasks, writes one brief per phase, hands each phase to a sub-agent, re-runs the project's own checks to verify the result, and keeps node status current so the human can watch the tree change. Use when the user says "plan this feature as a roadmap and run it", "orchestrate this", "break this into phases", "run this with sub-agents", "use sub-agents for each phase", or hands over a list of bugs or features and asks for it as a roadmap or in phases. Needs the RoadRaven app running with a roadmap open. Skip it for a single small edit.
---

# Orchestrate work as a live roadmap

You are the orchestrator: you scope the work, brief sub-agents (each follows
the `work-node` skill from this plugin), verify what they hand back and
decide. The plan lives in RoadRaven as a tree of nodes the human watches.

## First, check the app

Every RoadRaven tool talks to the desktop app on this machine. Call
`getOpenFile()` before anything else, also when resuming. If it fails or
shows nothing loaded, follow [references/app-unavailable.md](references/app-unavailable.md):
ask the human once, and if that does not help keep the plan in markdown as
[references/worklog-fallback.md](references/worklog-fallback.md) describes.

## The loop

1. **Understand, then prove.** What you conclude from reading the code is a
   hypothesis. For a bug, get a failing test or a measurement first; if it
   will not reproduce, report that instead of planning a fix.
2. **Find the project's own checks:** test, lint, type-check and build, in
   the README, the package manifest (`package.json`, `pyproject.toml`,
   `Cargo.toml`, `Makefile`, `go.mod`) or the CI config. Run them once before
   any change, so "it broke" later is a comparison.
3. **Plan as a roadmap.** Build the tree described below, then call
   `cameraFitView()` so the human sees all of it. Include, per phase, the
   existing tests it is expected to change and why, so a test that changes
   unexpectedly stands out.
4. **Run each phase.** Brief, spawn, verify, record (see below).
5. **Close.** Tell the human in plain language what changed, what was
   verified and what is open; anything noticed and left alone becomes a node.

## The roadmap shape

```
<goal>                    the whole piece of work; overview in the notes
  Stage 1 — <name>        stages run in order
    Phase A — <name>      one reviewable step, usually one commit
      <task>              created by the sub-agent that does it
      D-1 <decision>      options rejected, and why, in the notes
      <noticed item>      found during the phase, left for later
    Phase B — <name>      can run at the same time as Phase A
  Stage 2 — <name>        starts when Stage 1 is done
```

- **Siblings are what can run in parallel.** Phases that can run at the same
  time share one stage node; a node that must wait for another says
  `After: <id>` in its notes.
- **A stage is active while its phases run** and done in the call that
  completes its last phase; the goal is active from the first brief until
  you close it (step 5).
- **The goal node's notes are an overview** for an agent with no earlier
  context: what is being built, why, the decisions, where things are.
- Put the goal node where the human says, or under the open document's top
  node (`getRoadmap({ omitNotes: true, hideCompleted: true })` shows the tree,
  `getRoadmap({ rootId, depth })` one phase; `getNode()` one node's notes; `findNodes({ titleContains })` finds by name).
- Call `getTypeConfig()` first, and `getStatusConfig()` once and use its ids.
  Use a `type` id only if the document defines it, except `uat`, which the
  app and the pane know without it; otherwise leave `type` out. A status is
  named below by its category (open, active, waiting, done), default id in
  brackets; a roadmap with the older four has `in-progress` as its active status.
- Create nodes with `createNode({ parentId, title, type, status, notes })`
  and keep every returned id; the phase ids go into the briefs.
- **Decide for each phase whether it gets a `check`.** It is worth one where
  being finished matters and a command can judge it; what the human said about
  checks goes first. How to decide, and the acceptance tests you write before
  the brief: [references/checks.md](references/checks.md).
- **A `uat` child only when a human must look, click, confirm or decide:**
  `type: "uat"` under the phase, open, with **Steps** and **Expected** lists
  in the notes. What a check can judge gets none.
- Numbers (check results, counts) go in metadata, evidence and decisions in
  notes, the branch, pull request and verified commit in `git`.
- **Two or more nodes to change, or any sweep: one `updateNodes({ updates })`
  call,** all-or-nothing. One item is a whole transition:
  `{ nodeId, status, notes, notesMode: "append", metadata, git }`; without
  `notesMode` the new notes replace the old ones.

## Per phase

| When | Phase status | What you do |
|---|---|---|
| Brief sent | active (`building`) | Fill [references/brief-template.md](references/brief-template.md), one sub-agent per phase. Write `git: { branch }` on the phase, in its `updateNodes()` item or already in `createNode()`; if the project is not a git repository, leave `git` out. |
| Agent reports | active (`review` if the roadmap has it) | Read the diff against the request, point by point; confirm only the briefed files changed. Commit the phase, then `checkNode({ nodeId })` where a check guards it. |
| Sent back (fix round) | stays active | Brief the same phase node again, saying `Fix round <n>`, with a precise ask; the agent reopens its task node. Patching it yourself hides the defect from the agent and from the record. |
| Pull request open | stays active | Write `git: { pr, head }`. |
| Verified and, where the project uses pull requests, merged | done (`completed`) | Only you or the human set a done status. Where a check guards the phase, the app refuses it (`proof_required`) until that has passed. Set the phase and its task nodes done; set the `uat` child, if any, active, which notifies the human. |
| Needs a decision | waiting (`blocked`) | The question, as the last note. |

- **Done means done.** Active means someone works on it now; waiting for a
  human never keeps a phase there: their acceptance is the `uat` child.
- **Every brief starts with `RoadRaven node: <id>`,** or
  `RoadRaven node: none (<reason>)` for an agent without one, also when the
  human will paste it into another session. A reviewer gets
  `none (review of <id>)`; you append its verdict to that phase's notes.
- **Never set a `uat` node done or waiting yourself.** Back waiting: read the
  note, send the phase back as a fix round, re-verify, set the `uat` active.

## Rules that save retries

- **Numbers in a report are claims:** run the check or the tests yourself.
- **One owner per file at a time.** Two agents editing one file, or you
  committing while an agent is still editing, loses work.
- **`priority: "next"` (set from the pane) goes first;** once started, clear
  it: `updateNodeMetadata({ nodeId, patch: { priority: null } })`.
- **Only write to nodes you created or were given;** the rest is the human's.
- **`expectedRevision` counts every change in the roadmap,** so pass it only
  when a write replaces notes, a status or metadata you chose from your last
  read; an append never needs it. On `stale_write` nothing was written: read
  again and redo.
- **Decide with defaults,** one line of reason; ask only when the answer
  changes scope, product behaviour or something irreversible.
- **After an interruption, a context summary or in a new session on a plan,**
  right after `getOpenFile()`: `getRoadmap({ rootId, depth })` with the
  goal's id and `depth` 3, not the whole roadmap. Check each active or
  waiting node against its branch, pull request and your running agents. A
  task node none of them holds and not updated for 20 minutes (`updatedAt`)
  has stopped: send its phase back as a fix round. Fix the roadmap, then
  resume; never assume work landed because a report said so.
