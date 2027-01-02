---
phase: 03-share-summary
plan: 02
type: execute
wave: 1
depends_on: []
files_modified: [src/app.ts]
autonomous: true
requirements: []

must_haves:
  truths: ["Share link"]
  artifacts: []
  key_links: []
---

<objective>
Share link

Purpose: deliver the plan's slice of the phase goal
Output: working code and a SUMMARY
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/PROJECT.md
@.planning/ROADMAP.md
@.planning/STATE.md
</context>

<tasks>

<task type="auto">
  <name>Task 1: Make the link</name>
  <files>src/app.ts</files>
  <action>Implement: Make the link</action>
  <verify>npm test</verify>
  <done>Make the link works</done>
</task>

</tasks>

<verification>
npm test passes
</verification>

<success_criteria>
Share link
</success_criteria>

<output>
Create `.planning/phases/03-share-summary/03-02-SUMMARY.md` when done
</output>
