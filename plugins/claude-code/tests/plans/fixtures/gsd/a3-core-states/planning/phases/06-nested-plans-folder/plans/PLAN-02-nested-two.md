---
phase: 06-nested-plans-folder
plan: 02
type: execute
wave: 1
depends_on: []
files_modified: [src/app.ts]
autonomous: true
requirements: []

must_haves:
  truths: ["Nested two"]
  artifacts: []
  key_links: []
---

<objective>
Nested two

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
  <name>Task 1: Do nested two</name>
  <files>src/app.ts</files>
  <action>Implement: Do nested two</action>
  <verify>npm test</verify>
  <done>Do nested two works</done>
</task>

</tasks>

<verification>
npm test passes
</verification>

<success_criteria>
Nested two
</success_criteria>

<output>
Create `.planning/phases/06-nested-plans-folder/06-02-SUMMARY.md` when done
</output>
