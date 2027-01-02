---

description: "Task list template for feature implementation"
---

# Tasks: Checkout

**Input**: Design documents from `/specs/002-checkout/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create the checkout package in src/checkout/__init__.py
- [X] T002 [P] Add the payment provider SDK to pyproject.toml

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

- [X] T003 Create the Basket table migration in src/db/migrations/002_basket.py
- [ ] T004 [P] Configure payment provider keys in src/config.py

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - Keep a basket (Priority: P1) 🎯 MVP

**Goal**: A visitor adds bikes to a basket that survives a visit

**Independent Test**: Add a bike, close the tab, come back, the bike is still there

### Implementation for User Story 1

- [x] T005 [P] [US1] Create Basket model in src/models/basket.py
- [ ] T006 [US1] Implement BasketService in src/services/basket.py (depends on T005)
- [ ] T007 [US1] Implement POST /basket/items in src/api/basket.py

**Checkpoint**: At this point, User Story 1 should be fully functional and testable independently

---

## Phase 4: User Story 2 - Pay by card (Priority: P2)

**Goal**: A visitor pays for the basket by card

**Independent Test**: Pay with a test card and get a receipt by email

### Implementation for User Story 2

- [ ] T008 [P] [US2] Create Payment model in src/models/payment.py
- [ ] T009 [US2] Implement PaymentService in src/services/payment.py
- [ ] T010 [US2] Email the receipt in src/services/receipt.py

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [ ] T011 [P] Documentation updates in docs/
- [ ] T012 Run quickstart.md validation

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps task to specific user story for traceability

## Phase 6: Convergence

- [X] T013 Reject an empty basket at checkout per FR-004 (missing)
- [ ] T014 Store the receipt id on the payment per SC-002 (partial)
