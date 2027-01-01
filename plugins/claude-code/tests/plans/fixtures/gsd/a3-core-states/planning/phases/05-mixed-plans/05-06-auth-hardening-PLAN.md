---
phase: 05-mixed-plans
plan: 06
type: execute
wave: 1
depends_on: []
files_modified: [src/app.ts]
autonomous: true
requirements: []

must_haves:
  truths: ["Named file plan"]
  artifacts: []
  key_links: []
---

<objective>
Named file plan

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
  <name>Task 1: Has a slug in its file name</name>
  <files>src/app.ts</files>
  <action>Implement: Has a slug in its file name</action>
  <verify>npm test</verify>
  <done>Has a slug in its file name works</done>
</task>

</tasks>

<verification>
npm test passes
</verification>

<success_criteria>
Named file plan
</success_criteria>

<output>
Create `.planning/phases/05-mixed-plans/05-06-SUMMARY.md` when done
</output>
