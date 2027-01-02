---

description: "Task list template for feature implementation"
---

# Tasks: Gift cards

**Input**: Design documents from `/docs/features/gift-cards/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create the giftcards package in src/giftcards/package.json
- [X] T002 [P] Add the barcode library to package.json

---

## Phase 2: User Story 1 - Buy a gift card (Priority: P1) 🎯 MVP

**Goal**: A visitor buys a gift card of a chosen amount

**Independent Test**: Buy a 50 EUR card and get its code by email

### Implementation for User Story 1

- [X] T003 [P] [US1] Create GiftCard model in src/models/gift-card.ts
- [ ] T004 [US1] Implement GiftCardService in src/services/gift-card.ts
- [ ] T005 [US1] Implement POST /gift-cards in src/api/gift-cards.ts

---

## Phase 3: User Story 2 - Pay with a gift card (Priority: P2)

**Goal**: A visitor pays part of an order with a gift card

**Independent Test**: Pay a 70 EUR order with a 50 EUR card and 20 EUR by card

### Implementation for User Story 2

- [ ] T006 [US2] Apply a gift card at checkout in src/services/checkout.ts
