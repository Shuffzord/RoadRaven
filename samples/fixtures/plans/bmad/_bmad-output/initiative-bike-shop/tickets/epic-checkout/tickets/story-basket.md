---
id: 1
type: story
title: "Basket"
parent: epic-checkout
covers: [E02-REQ-01, E02-REQ-02, E02-REQ-03]
invariants: [INV-1]
after: ["1.1"]
refined: true
hitl: false
risk: low
---

# Basket

## Description

A shopper collects bikes in a basket before paying.

- What a shopper does: adds a bike of the catalogue, removes it again, and looks at the basket.
- What shows: one line per bike and the total in euros, VAT included.
- What it builds on: the bike list and the price form of Browse bikes (ticket 1.1).
- Where it runs: `python3 -m shop basket`, `basket add <name> <size>`, `basket remove <name> <size>`. The basket is kept between commands.

## Requirements

- **E02-REQ-01 — Add to basket:** WHEN a shopper adds a bike of the catalogue to the basket, the shop shall show the basket with that bike and the total.
- **E02-REQ-02 — Remove from basket:** WHEN a shopper removes a bike from the basket, the shop shall show the basket without that bike and the new total.
- **E02-REQ-03 — Unknown bike:** IF a shopper adds a bike that is not in the catalogue, THEN the shop shall refuse it with the message "No such bike".

## Invariants & Boundaries

- Binding invariants: `INV-1` (prices in euros with VAT)
- Must not change: the catalogue's output.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-01 | Add City Glide M (649.50) and Trail Fox L (2150.00) | Two lines and "Total: €2,799.50 incl. VAT" | Automated test at the basket's public functions |
| E02-REQ-02 | Then remove City Glide M | One line and "Total: €2,150.00 incl. VAT" | Automated test at the basket's public functions |
| E02-REQ-03 | Add "Unicorn" XS | "No such bike"; the basket is unchanged | Automated test; command-line check |
| INV-1 | An empty basket | "Total: €0.00 incl. VAT" | Automated test |

Verify: Run `python3 -m shop basket add "City Glide" M`, then `python3 -m shop basket`: the bike and the total show.

## References

- parent — _bmad-output/initiative-bike-shop/tickets/epic-checkout/epic-checkout.md, section Requirements
