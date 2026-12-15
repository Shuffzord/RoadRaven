---
name: orchestrate
description: Plans a multi-step piece of work as a live roadmap tree in the RoadRaven desktop app and runs it phase by phase with sub-agents. Breaks the request into a root, phases and tasks, writes one brief per phase, hands each phase to a sub-agent, re-runs the project's own checks to verify the result, and keeps node status current so the human can watch the tree change. Use when the user says "plan this feature as a roadmap and run it", "orchestrate this", "break this into phases", "run this with sub-agents", "use sub-agents for each phase", or hands over a list of bugs or features and asks for it as a roadmap or in phases. Needs the RoadRaven app running with a roadmap open. Skip it for a single small edit.
---

# Orchestrate work as a live roadmap

You are the orchestrator. You scope the work, brief sub-agents, verify what
they hand back, and make decisions. The sub-agents do the editing, each one
following the `work-node` skill from this plugin. The plan and its progress
live in RoadRaven as a tree of nodes, so the human can glance at the app and
see what is planned, what is running and what is stuck.

## First, check the app

Every RoadRaven tool talks to the desktop app on this machine. Call
`getOpenFile()` before planning anything. If it fails or shows nothing
loaded, follow [references/app-unavailable.md](references/app-unavailable.md):
ask the human once, and if that does not help keep the plan in markdown as
[references/worklog-fallback.md](references/worklog-fallback.md) describes.

## The loop

1. **Understand, then prove.** Read the code before planning. What you
   conclude from reading is a hypothesis. For a bug, get a failing test or a
   measurement first; if it will not reproduce, report that instead of
   planning a fix. Diagnoses made only by reading code are wrong often
   enough that this step pays for itself.
2. **Find the project's own checks.** Look for the test, lint, type-check
   and build commands in the README, the package manifest (`package.json`
   scripts, `pyproject.toml`, `Cargo.toml`, `Makefile`, `go.mod`) and the CI
   config; ask if unclear. Run them once before any change so "it broke"
   later is a comparison.
3. **Plan as a roadmap.** Build the tree described below. Include, per phase,
   the existing tests it is expected to change and why, so a test that
   changes unexpectedly stands out.
4. **Run each phase.** Brief, spawn, verify, record (see below).
5. **Close.** Tell the human in plain language what changed, what was
   verified and what is still open. Anything noticed and left alone becomes
   a child node, so it is not lost in a chat log.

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
- **The goal node's notes are an overview** for an agent with no earlier
  context: what is being built, why, the decisions, where things are.
- Put the goal node where the human says, or under the open document's top
  node (`getRoadmap({ omitNotes: true, hideCompleted: true })` shows the tree,
  `getRoadmap({ rootId, depth })` one phase; `getNode()` one node's notes; `findNodes({ titleContains })` finds by name).
- Call `getTypeConfig()` and `getStatusConfig()` first. Use a `type` id only
  if the document defines it; otherwise leave `type` out rather than invent
  one. Statuses are always `not-started`, `in-progress`, `completed` or
  `blocked`.
- Create nodes with `createNode({ parentId, title, type, status, notes })`
  and keep every returned id; the phase ids go into the briefs.
- **A `uat` child only when a human must look, click, confirm or decide:**
  `type: "uat"` under the phase, `not-started`, with **Steps** and
  **Expected** lists in the notes. A change no user can see gets none.
- Numbers (check results, counts) go in metadata, evidence and decisions in
  notes, the branch, pull request and verified commit in `git`.
- **Two or more nodes to change, or any sweep: one `updateNodes({ updates })`
  call,** all-or-nothing. One item is a whole transition:
  `{ nodeId, status, notes, notesMode: "append", metadata, git }`; without
  `notesMode` the new notes replace the old ones.
- Call `cameraFitView()` after building the tree so the human sees all of it.

## Per phase

| When | Phase status | What you do |
|---|---|---|
| Brief sent | `in-progress` | Fill [references/brief-template.md](references/brief-template.md), one sub-agent per phase. Write `git: { branch }` on the phase, in its `updateNodes()` item or already in `createNode()`. |
| Agent reports | `in-progress` | Re-run the project's checks yourself and read the diff. Confirm only the briefed files changed. |
| Sent back (fix round) | `in-progress` | Same phase node, no new one, with a precise ask. Patching it yourself hides the defect from the agent and from the record. |
| Pull request open | `in-progress` | Write `git: { pr, head }`. |
| Verified and, where the project uses pull requests, merged | `completed` | Check results in metadata; set the `uat` child, if any, `in-progress`, which notifies the human. If they want commits, one per phase. |
| Needs a decision | `blocked` | The question, as the last note. |

- **Done means done.** Waiting for a human never keeps a phase `in-progress`;
  their acceptance lives in the `uat` child.
- **`in-progress` means someone is working on it now,** up to the merge.
- **Every brief starts with `RoadRaven node: <id>`,** or
  `RoadRaven node: none (<reason>)` for an agent without one, also when the
  human will paste it into another session. A reviewer gets
  `none (review of <id>)`; you append its verdict to that phase's notes.
- **Never set a `uat` node `completed` or `blocked` yourself.** Back as
  `blocked`: read the note, reopen the phase, fix, re-verify, set the `uat`
  node `in-progress` again.

## Rules that save retries

- **Numbers in a report are claims.** Re-run the checks yourself; trust
  output you produced, not figures typed into a summary.
- **One owner per file at a time.** Two agents editing one file, or you
  committing while an agent is still editing, loses work.
- **`priority: "next"` (set from the pane) goes first;** once started, clear
  it: `updateNodeMetadata({ nodeId, patch: { priority: null } })`.
- **Only write to nodes you created or were given.** The rest of the roadmap
  belongs to the human. Never delete or rename their nodes.
- **Pass `expectedRevision`** from your last read when a write must not
  clobber the human's edits; on `stale_write`, read again and redo.
- **Decide with defaults.** State the decision, give a one-line reason, and
  move on. Ask the human only when the answer changes direction: scope,
  product behaviour, something irreversible.
- **After an interruption or a context summary,** before anything else:
  `findNodes({ status: "in-progress" })`, check each node against its branch,
  its pull request and the agents running, correct the roadmap, then resume.
  Never assume work landed because a report said so.
