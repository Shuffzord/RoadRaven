---
id: 2
type: story
title: "Card payments"
parent: epic-checkout
covers: [E02-REQ-04, E02-REQ-05, E02-REQ-06]
okrs: [OKR-1]
invariants: [INV-1, INV-2]
after: [1]
refined: true
hitl: false
risk: medium
---

# Card payments

## Description

A shopper pays the basket by card.

- How the card is charged: the shop hands a card token to the card provider; the provider runs in its sandbox until the shop opens.
- What a paid order is: a line in the order log with the bikes and the total. The shop owner counts these lines for `OKR-1`.
- What is never kept: a card number or a card token.
- What it builds on: the basket and its total (ticket 1).
- Where it runs: `python3 -m shop pay --card-token <token>`.

## Requirements

- **E02-REQ-04 — Card payment:** WHEN the card provider accepts the shopper's card, the shop shall record the order as paid with the basket total.
- **E02-REQ-05 — Declined card:** IF the card provider declines the card, THEN the shop shall keep the basket and show the message "Card declined".
- **E02-REQ-06 (OKR-1) — Paid order count:** WHEN an order is paid, the shop shall add it to the order log the shop owner counts.

## Invariants & Boundaries

- Binding invariants: `INV-1` (prices in euros with VAT), `INV-2` (no card numbers kept)
- Must not change: the basket commands.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-04 | Basket with City Glide M; token the sandbox accepts | "Paid €649.50 incl. VAT"; the basket is empty | Automated test at the payment's public function; command-line check |
| E02-REQ-05 | Same basket; token the sandbox declines | "Card declined"; the basket still holds the bike; no order | Automated test |
| E02-REQ-06 (OKR-1) | Two paid orders | The order log holds two orders with their bikes and totals | Automated test |
| INV-2 | A paid order | Neither the order log nor the basket file holds the token | Automated test reading both files |

Verify: Run `python3 -m shop pay --card-token tok_ok` with a bike in the basket: the order shows as paid with the basket total.

## References

- parent — _bmad-output/initiative-bike-shop/tickets/epic-checkout/epic-checkout.md, section Requirements
