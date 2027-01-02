---
id: 1
type: story
title: "Browse bikes"
parent: epic-catalogue
covers: [E01-REQ-01, E01-REQ-02]
invariants: [INV-1]
after: []
refined: true
hitl: false
risk: low
---

# Browse bikes

## Description

A shopper opens the catalogue and sees every bike on sale.

- What shows: one line per bike with its name, frame size and price in euros, VAT included.
- Where the bikes come from: the bike list, a file the shop owner edits by hand.
- Where it runs: the command-line demo shop, `python3 -m shop catalogue`.

## Requirements

- **E01-REQ-01 — Bike list:** WHEN a shopper opens the catalogue, the shop shall list every bike of the bike list with its name, frame size and price.
- **E01-REQ-02 — Empty list:** IF the bike list holds no bike, THEN the shop shall show the message "No bikes on sale".

## Invariants & Boundaries

- Binding invariants: `INV-1` (prices in euros with VAT)
- Must not change: the bike list stays a file edited by hand.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-01 | A bike list with three bikes | Three lines, each with name, frame size and price | Automated test at the catalogue's public function |
| E01-REQ-02 | An empty bike list | The message "No bikes on sale" | Automated test at the catalogue's public function |
| INV-1 | A bike priced 1299 euros | The line shows "€1,299.00 incl. VAT" | Automated test; command-line check |

Verify: Run `python3 -m shop catalogue`: every bike of the bike list shows with name, frame size and price in euros.

## References

- parent — _bmad-output/initiative-bike-shop/tickets/epic-catalogue/epic-catalogue.md, section Requirements
