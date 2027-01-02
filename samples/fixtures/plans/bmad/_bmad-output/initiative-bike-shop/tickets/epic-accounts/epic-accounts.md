---
type: epic
title: "Accounts"
parent: initiative-bike-shop
covers: [CAP-3]
okrs: []
invariants: []
sources: []
companions: []
after: []
refined: true
risk: low
---

# Accounts

## Description

A shopper keeps an account at the shop: signs in by email and sees past orders.

## Outcome

A shopper signs in and sees the orders paid before.

## Requirements

- **E03-REQ-01 — Sign in by email:** WHEN a shopper opens the sign-in link the shop sent to the shopper's email address, the shop shall sign the shopper in.
- **E03-REQ-02 — Stale link:** IF a sign-in link is older than 15 minutes, THEN the shop shall refuse it with the message "This link has expired".
- **E03-REQ-03 — Order history:** WHEN a signed-in shopper opens the account, the shop shall list the shopper's paid orders with their bikes and totals.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Email sign in: a link by email signs the shopper in | E03-REQ-01, E03-REQ-02 | | |
| **S2** | Order history: the signed-in shopper sees the paid orders | E03-REQ-03 | | |

## Done when

- A shopper who paid an order signs in later and sees that order.

## Boundaries

- Touch point: paid orders — read only; owner: epic-checkout
- Non-goal: sign in with Google or other accounts.

## References

- parent — _bmad-output/initiative-bike-shop/initiative-bike-shop.md, section Capabilities

## Notes

- Decision: 2027-01-01 — no epic PRD: the owner settled sign in by an emailed link, no passwords; hobby stakes.
- Decision: 2027-01-01 — two stories, left as entries and detailed when picked up; the owner's call.
- Decision: 2027-01-01 — Order history waits on Card payments (2.2) for the order log.
