# Roadmap: Bike shop storefront

## Overview

A storefront for a bike shop: list the bikes, sell them, then let customers sign in.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Catalogue** - Bikes, sizes and stock (completed 2027-01-01)
- [ ] **Phase 2: Checkout** - Basket and card payments
- [ ] **Phase 3: Accounts** - Sign in and past orders

## Phase Details

### Phase 1: Catalogue
**Goal**: A customer can browse the bikes in stock by size
**Depends on**: Nothing (first phase)
**Requirements**: CAT-01, CAT-02
**Success Criteria** (what must be TRUE):
  1. Customer can see every bike in stock
  2. Customer can filter the bikes by size
**Plans**: 2/2 plans complete

Plans:
- [x] 01-01-PLAN.md — Product data
- [x] 01-02-PLAN.md — Listing page

### Phase 2: Checkout
**Goal**: A customer can pay for a basket by card
**Depends on**: Phase 1
**Requirements**: PAY-01, PAY-02
**Success Criteria** (what must be TRUE):
  1. Customer can put a bike in a basket
  2. Customer can pay by card and gets a receipt
**Plans**: 1/2 plans executed

Plans:
- [x] 02-01-PLAN.md — Basket
- [ ] 02-02-PLAN.md — Card payments

### Phase 3: Accounts
**Goal**: A customer can sign in and see past orders
**Depends on**: Phase 2
**Requirements**: ACC-01
**Success Criteria** (what must be TRUE):
  1. Customer can sign in by email
**Plans**: 0/1 plans executed

Plans:
- [ ] 03-01-PLAN.md — Email sign in

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Catalogue | 2/2 | Complete    | 2027-01-01 |
| 2. Checkout | 1/2 | In Progress | - |
| 3. Accounts | 0/1 | Planned     | - |
