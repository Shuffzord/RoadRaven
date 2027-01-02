---
phase: PAY-payment-gateway
plan: 01
type: execute
wave: 1
depends_on: []
files_modified: [src/app.ts]
autonomous: true
requirements: []

must_haves:
  truths: ["Charge a card"]
  artifacts: []
  key_links: []
---

<objective>
Charge a card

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
  <name>Task 1: Call the gateway</name>
  <files>src/app.ts</files>
  <action>Implement: Call the gateway</action>
  <verify>npm test</verify>
  <done>Call the gateway works</done>
</task>

</tasks>

<verification>
npm test passes
</verification>

<success_criteria>
Charge a card
</success_criteria>

<output>
Create `.planning/phases/PAY-payment-gateway/PAY-01-SUMMARY.md` when done
</output>
