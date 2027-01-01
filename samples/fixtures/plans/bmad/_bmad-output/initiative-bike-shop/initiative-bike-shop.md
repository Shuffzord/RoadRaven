---
type: initiative
title: "Shoppers buy a bike online"
okrs: [OKR-1]
sources: []
companions: []
after: []
status: in-progress
risk: medium
---

# Shoppers buy a bike online

## Description

The bike shop sells online. A shopper finds a bike in the catalogue, puts it in a basket, pays by card, and can keep an account for the next visit. The input is the shop owner's request in this chat; there is no PRD.

## Outcome

A shopper buys a bike on the shop's site without help from the shop owner.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Children |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Test orders in a row that go from catalogue to paid without help | 0 | 5 | 10 | 20 | The shop owner places test orders on the demo shop and counts them | CAP-2 |

## Capabilities

| ID | Capability / Workstream | Owning Children | OKRs Moved |
| --- | --- | --- | --- |
| CAP-1 | Catalogue: a shopper sees the bikes on sale and narrows them to a frame size | epic-catalogue | |
| CAP-2 | Checkout: a shopper fills a basket and pays for it by card | epic-checkout | OKR-1 |
| CAP-3 | Accounts: a shopper signs in and sees past orders | epic-accounts | |

## Invariants

- **INV-1 — Prices in euros with VAT:** The shop shall show every price in euros with VAT included.
- **INV-2 — No card numbers kept:** The shop shall not store a card number.

## Done when

- The shop owner places 10 test orders in a row on the demo shop, from catalogue to paid, without help (`OKR-1`, Good).
- Every price on the catalogue, the basket and the receipt is in euros with VAT included (`INV-1`).
- No file or table of the shop holds a card number (`INV-2`).

## Boundaries

- Non-goal: shipping and delivery tracking.
- Non-goal: stock management; the bike list is edited by hand.
- Non-goal: Apple Pay and other wallets.

## References

- input — the shop owner's request in chat, 2027-01-01

## Notes

- Decision: 2027-01-01 — hobby stakes; the owner skips product, UX and architecture specialists.
- Decision: 2027-01-01 — three epics, one per capability, in build order Catalogue, Checkout, Accounts; the basket and card payments stay in one epic because a basket alone is nothing a shopper can finish.
- Decision: 2027-01-01 — Checkout waits on the catalogue's bike list with prices; Accounts waits on paid orders.
