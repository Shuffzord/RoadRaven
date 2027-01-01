---
phase: 03-share-summary
plan: 01
type: execute
wave: 1
depends_on: []
files_modified: [src/app.ts]
autonomous: true
requirements: []

must_haves:
  truths: ["Public hike page"]
  artifacts: []
  key_links: []
---

<objective>
Public hike page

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
  <name>Task 1: Render the public page</name>
  <files>src/app.ts</files>
  <action>Implement: Render the public page</action>
  <verify>npm test</verify>
  <done>Render the public page works</done>
</task>

</tasks>

<verification>
npm test passes
</verification>

<success_criteria>
Public hike page
</success_criteria>

<output>
Create `.planning/phases/03-share-summary/03-01-SUMMARY.md` when done
</output>
