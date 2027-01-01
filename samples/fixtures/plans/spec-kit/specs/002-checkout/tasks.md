---

description: "Task list template for feature implementation"
---

# Tasks: Checkout

**Input**: Design documents from `/specs/002-checkout/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: The feature specification asks for no test tasks.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create the checkout module in src/checkout/index.ts

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

- [X] T002 Create the basket table in src/db/migrations/002_basket.sql

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - Keep a basket (Priority: P1) 🎯 MVP

**Goal**: A visitor adds bikes to a basket and finds them there on the next visit.

**Independent Test**: Add a bike, close the tab, come back: the bike is still in the basket.

### Implementation for User Story 1

- [X] T003 [P] [US1] Add a bike to the basket in src/services/basket.ts
- [X] T004 [US1] Keep the basket between visits in src/services/basket-store.ts

**Checkpoint**: At this point, User Story 1 should be fully functional and testable independently

---

## Phase 4: User Story 2 - Pay by card (Priority: P2)

**Goal**: A visitor pays for the basket by card and gets a receipt by email.

**Independent Test**: Pay with a test card and find the receipt in the inbox.

### Implementation for User Story 2

- [ ] T005 [P] [US2] Take card payments in src/services/payment.ts
- [ ] T006 [US2] Email the receipt in src/services/receipt.ts

**Checkpoint**: At this point, User Story 2 should be fully functional and testable independently

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [ ] T007 Run quickstart.md validation

---

## Dependencies & Execution Order

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories
- **User Story 1 (P1)**: Can start after Foundational (Phase 2)
- **User Story 2 (P2)**: Can start after Foundational (Phase 2); builds on User Story 1
- **Polish (Final Phase)**: Depends on both user stories being complete

## Implementation Strategy

1. Complete Phase 1: Setup and Phase 2: Foundational
2. Complete User Story 1, then **STOP and VALIDATE**: test it independently (MVP)
3. Add User Story 2, test it independently, then polish
