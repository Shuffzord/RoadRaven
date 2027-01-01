---
id: 1
type: bug
title: "Size filter finds no bike when the size is typed in lower case"
parent: none
covers: []
after: []
refined: true
hitl: false
risk: low
severity: P2
---

# Size filter finds no bike when the size is typed in lower case

## Description

The catalogue shows "No bikes in this size" when a shopper types the frame size in lower case, although the shop has bikes of that size. The catalogue must show the same bikes for `m` as for `M`.

## Reproduction

1. On commit `709ca10`, run `python3 -m shop catalogue --size M`. Actual and expected: the two M bikes.
2. Run `python3 -m shop catalogue --size m`. Actual: `No bikes in this size`, exit 0. Expected: the same two M bikes.

## Cause Hypothesis

The size filter compares the typed size with the size in the bike list letter for letter, so `m` is not `M`.

## Acceptance Criteria

- **BUG-01 — Expected behavior:** WHEN a shopper picks a frame size in lower case, the shop shall list the bikes of that frame size.
- **BUG-02 — Regression tests:** WHEN the test suite runs, new regression tests shall fail without the fix and pass across affected cases.
- **BUG-03 — No-change proof:** IF the reproduction passes on current code, THEN the implementer shall record proof in `bug-size-filter-finds-no-bike-when-the-size-is-typed-in-lower-ca-result.md` without editing this ticket file (superseding `BUG-01` and `BUG-02`).

## References

- parent — none
- story — _bmad-output/initiative-bike-shop/tickets/epic-catalogue/tickets/story-filter-by-size.md, section Requirements
