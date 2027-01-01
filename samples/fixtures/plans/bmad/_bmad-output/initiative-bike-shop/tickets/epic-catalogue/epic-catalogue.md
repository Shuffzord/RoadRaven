---
type: epic
title: "Catalogue"
parent: initiative-bike-shop
covers: [CAP-1]
okrs: []
invariants: [INV-1]
sources: []
companions: []
after: []
status: done
refined: true
risk: low
---

# Catalogue

## Description

The shop shows the bikes on sale. A shopper reads the list with prices and narrows it to one frame size. The bike list is a file the shop owner edits by hand.

## Outcome

A shopper sees every bike on sale with its price and finds the ones in a frame size.

## Invariants

- **INV-1 — Prices in euros with VAT:** The shop shall show every price in euros with VAT included.

## Requirements

- **E01-REQ-01 — Bike list:** WHEN a shopper opens the catalogue, the shop shall list every bike of the bike list with its name, frame size and price.
- **E01-REQ-02 — Empty list:** IF the bike list holds no bike, THEN the shop shall show the message "No bikes on sale".
- **E01-REQ-03 — Size filter:** WHEN a shopper picks a frame size, the shop shall list only the bikes of that frame size.
- **E01-REQ-04 — No bike in the size:** IF no bike has the picked frame size, THEN the shop shall show the message "No bikes in this size".

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Browse bikes: the list with names, sizes and prices | E01-REQ-01, E01-REQ-02 | INV-1 | |
| **S2** | Filter by size: the list narrowed to one frame size | E01-REQ-03, E01-REQ-04 | INV-1 | |

## Done when

- A shopper sees every bike on sale with its price in euros, VAT included (`INV-1`).
- A shopper who picks a frame size sees only bikes of that size.

## Boundaries

- Non-goal: search by words.
- Non-goal: stock levels; a bike on the list is on sale.

## References

- parent — _bmad-output/initiative-bike-shop/initiative-bike-shop.md, section Capabilities

## Notes

- Decision: 2027-01-01 — no epic PRD: the initiative and the owner's answers settle how the catalogue works; hobby stakes.
- Decision: 2027-01-01 — the shop runs as a command-line demo first (`python3 -m shop`); the owner's call.
- Decision: 2027-01-01 — two stories in one lane: Browse bikes, then Filter by size, which reads the same list.
- Decision: 2027-01-01 — closed on the owner's confirmation after the closure check: both stories are done and each `Done when` line shows on the demo shop; the owner declined a retrospective.
