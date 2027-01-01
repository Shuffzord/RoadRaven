---
type: epic
title: "Checkout"
parent: initiative-bike-shop
covers: [CAP-2]
okrs: [OKR-1]
invariants: [INV-1, INV-2]
sources: []
companions: []
after: []
status: in-progress
refined: true
risk: medium
---

# Checkout

## Description

A shopper puts bikes from the catalogue in a basket, sees the total, and pays it by card. The shop sends a receipt by email.

## Outcome

A shopper pays by card for the bikes in the basket, without help from the shop owner.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Test orders in a row that go from catalogue to paid without help | 0 | 5 | 10 | 20 | The shop owner places test orders on the demo shop and counts them in the order log | S2 |

## Invariants

- **INV-1 — Prices in euros with VAT:** The shop shall show every price in euros with VAT included.
- **INV-2 — No card numbers kept:** The shop shall not store a card number.

## Requirements

- **E02-REQ-01 — Add to basket:** WHEN a shopper adds a bike of the catalogue to the basket, the shop shall show the basket with that bike and the total.
- **E02-REQ-02 — Remove from basket:** WHEN a shopper removes a bike from the basket, the shop shall show the basket without that bike and the new total.
- **E02-REQ-03 — Unknown bike:** IF a shopper adds a bike that is not in the catalogue, THEN the shop shall refuse it with the message "No such bike".
- **E02-REQ-04 — Card payment:** WHEN the card provider accepts the shopper's card, the shop shall record the order as paid with the basket total.
- **E02-REQ-05 — Declined card:** IF the card provider declines the card, THEN the shop shall keep the basket and show the message "Card declined".
- **E02-REQ-06 (OKR-1) — Paid order count:** WHEN an order is paid, the shop shall add it to the order log the shop owner counts.
- **E02-REQ-07 — Receipt email:** WHEN an order is paid, the shop shall send the shopper a receipt by email with the bikes and the total.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Basket: add and remove bikes, see the total | E02-REQ-01, E02-REQ-02, E02-REQ-03 | INV-1 | |
| **S2** | Card payments: pay the basket, paid orders in the order log | E02-REQ-04, E02-REQ-05, E02-REQ-06 | INV-1, INV-2 | OKR-1 |
| **S3** | Receipt email: the shopper gets a receipt after paying | E02-REQ-07 | INV-1 | |

## Done when

- The shop owner places 10 test orders in a row from basket to paid without help (`OKR-1`, Good).
- The basket total is in euros with VAT included (`INV-1`).
- The shop holds no card number after a payment (`INV-2`).

## Boundaries

- Touch point: the bike list — read for names and prices; owner: epic-catalogue
- Non-goal: Apple Pay and other wallets.
- Non-goal: refunds.

## References

- parent — _bmad-output/initiative-bike-shop/initiative-bike-shop.md, section Capabilities

## Notes

- Decision: 2027-01-01 — no epic PRD: the initiative and the owner's answers settle the checkout; hobby stakes.
- Decision: 2027-01-01 — the card provider runs in its sandbox until the shop opens; the owner's call.
- Decision: 2027-01-01 — three stories in one lane: Basket, Card payments, Receipt email; each waits on the one before.
- Decision: 2027-01-01 — Receipt email is built straight from its entry, with no Refined Story; the owner's call. The owner opens the email account first.
