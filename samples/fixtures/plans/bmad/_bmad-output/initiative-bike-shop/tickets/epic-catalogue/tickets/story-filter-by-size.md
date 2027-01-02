---
id: 2
type: story
title: "Filter by size"
parent: epic-catalogue
covers: [E01-REQ-03, E01-REQ-04]
invariants: [INV-1]
after: [1]
refined: true
hitl: false
risk: low
---

# Filter by size

## Description

A shopper narrows the catalogue to one frame size.

- What shows: only the bikes of the picked frame size, in the same form as the full list.
- What it builds on: the catalogue of Browse bikes (ticket 1).
- Where it runs: `python3 -m shop catalogue --size <size>`.

## Requirements

- **E01-REQ-03 — Size filter:** WHEN a shopper picks a frame size, the shop shall list only the bikes of that frame size.
- **E01-REQ-04 — No bike in the size:** IF no bike has the picked frame size, THEN the shop shall show the message "No bikes in this size".

## Invariants & Boundaries

- Binding invariants: `INV-1` (prices in euros with VAT)
- Must not change: the full list of Browse bikes when no size is picked.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-03 | Sizes S, M, M in the list; size M picked | The two M bikes, no S bike | Automated test at the catalogue's public function |
| E01-REQ-04 | Size XL picked; no XL bike | The message "No bikes in this size" | Automated test at the catalogue's public function |
| INV-1 | Size M picked | Each line shows its price as "€… incl. VAT" | Automated test |

Verify: Run `python3 -m shop catalogue --size M`: only bikes with frame size M show.

## References

- parent — _bmad-output/initiative-bike-shop/tickets/epic-catalogue/epic-catalogue.md, section Requirements
