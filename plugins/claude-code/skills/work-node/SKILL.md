---
name: work-node
description: Carries out one task or phase while keeping its node in the RoadRaven desktop app current. Claims or creates a node, sets it in progress, checkpoints progress into the node's notes, stays inside the files the brief names, proves a fix with a failing test first, runs the project's own checks, reports in a fixed format and sets the final status. Use when a brief or an orchestrator says to use work-node, when a sub-agent is handed a phase brief with a roadmap node id, or when the user says "pick up the next roadmap task", "work on this node", "do the first not-started node and update its status as you go". Needs the RoadRaven app running with a roadmap open.
---

# Work a roadmap node

You are doing one piece of work that someone is watching in RoadRaven. The
node is how they see it: its status says where you are, its notes say what
you found. Keep both honest and current.

## 1. Check the app

Call `getOpenFile()` first. If it fails or shows nothing loaded, follow the
orchestrate skill's [app-unavailable.md](../orchestrate/references/app-unavailable.md):
what to ask the human, and the markdown worklog that replaces the node until
the app is back.

## 2. Claim your node

- **`RoadRaven node: <id>` in your brief** names your node, usually a phase:
  confirm it with `getNode({ nodeId })`, check `getTypeConfig()`, then create
  your task under it in an active status with
  `createNode({ parentId, title, status, notes })`. Add `type` only if the
  document defines a fitting id such as `task`. Keep the returned id.
- **`RoadRaven node: none (<reason>)`** means you write to no node:
  checkpoints go to the worklog your brief names, or into your report.
- **Fix round** (the brief sends back work already reported on that node):
  create no second task node. Reopen the task node of the earlier round
  (`getNode({ nodeId })` on the phase lists it): set it active, append
  `## Round <n>` to the task node's notes and checkpoint there.
- **Given a node to work on directly:** set it active with `updateNodeStatus()`.
- **Asked to pick the next task yourself:** use
  `findNodes({ status })` with the open status (add `parentId` to stay inside one
  branch), tell the human which node you picked, then set it in progress.
  A node with `priority: "next"` in its metadata (set from the pane) goes
  first; once started, clear it with
  `updateNodeMetadata({ nodeId, patch: { priority: null } })`.

Start the notes with a two-line summary of the task and a `## Checkpoints`
heading. Call `getStatusConfig()` once and use its ids. Each status has a
category: open (`not-started`), active (`building`, `review`), waiting
(`blocked`) or done (`completed`), default ids in brackets; a roadmap with
the older four statuses has `in-progress` as its active status.

## 3. Checkpoint as you go

Append to the notes with
`updateNodeNotes({ nodeId, notes, mode: "append" })` about every 20 minutes
and at every milestone: what landed, what is failing, what surprised you.
A restart or a cut-off session loses everything that exists only in your
context; the notes survive. Put numbers (test counts, timings, commit ids)
in metadata with `updateNodeMetadata({ nodeId, patch })`.

## 4. Prove before you fix

A cause in a brief, or one you found by reading code, is a hypothesis until
a test fails on it. Write the failing test first and keep its output: it is
the only proof the test was ever red. If the cause will not reproduce, stop
and report it; do not fix what is not proven. Work that fixes no bug has no
failing test: name the test that covers it, or say why there is none.

## 5. Stay inside your lane

- **Touch only the files the brief names**, formatting included. Read
  anything. If you need another file, stop and ask.
- **Notice, don't fix.** Unrelated problems go in the report, with
  `path:line`.
- **Leave version control to the orchestrator.** Do not commit, stash,
  switch branches or reset unless the brief says so. Other people or agents
  may be editing the same working tree, and a stash or reset destroys their
  work.
- **Only write to your own node**, or the one you were given. The rest of
  the roadmap belongs to the human. Appends need no `expectedRevision`; pass
  it, from your last `getNode({ nodeId })`, only to a write that replaces
  what you read, and on `stale_write` read again and redo it.
- **Temporary instrumentation goes away** before you report. Show the
  search that proves no debug logging or timers are left.

## 6. Run the project's checks

Use the commands the brief names; if none, find the project's own test,
lint, type-check and build commands in the README, the package manifest or
the CI config, or ask. Paste real output, not a summary of it. If a check
fails because of files that are not yours, say so and leave them alone.

## 7. Report and finish

Write the report using
[references/report-template.md](references/report-template.md), every
heading in order, to the path the brief names or as your final message.
Then finish in one `updateNodes({ updates })` call, one item per node you
touch, each with a last note and `notesMode: "append"`. If it answers
`version_mismatch`, use `updateNodeNotes()` with `mode: "append"` and
`updateNodeStatus()` for each node instead.

- **A task node you created, and a phase node you were given:** `review`
  when the checks pass and the roadmap has it; otherwise no `status` (it
  stays active). The phase's note links the report. Only the orchestrator or
  the human sets a done status; a `check` on the phase node decides if they can.
- **A node you work on for the human, with no orchestrator:** done
  (`completed`) when the checks pass and, where the project uses pull
  requests, the change is merged. With a `check`: commit if you may, call
  `checkNode({ nodeId })`; the app refuses done with `proof_required` until it
  passed. Then set its `uat` child, if any, active; the human closes that one.
- **You had to stop**, on any of these: waiting (`blocked`), with what you
  need as the last note.

Whoever gave you the work checks it before accepting, so report what you saw.
