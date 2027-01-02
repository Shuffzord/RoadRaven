---

description: "Task list template for feature implementation"
---

# Tasks: Loyalty points

**Input**: Design documents from `/specs/001-loyalty-points/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [ ] T001 Create the loyalty package in src/loyalty/__init__.py
- [ ] T002 [P] Configure Jest for the web client in web/__tests__/setup.ts
- [ ] T003 [P] Add `LOYALTY_ENABLED` to the feature flags in src/config/flags.py

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

- [ ] T004 Create the PointsLedger table migration in src/db/migrations/003_points_ledger.py, enforcing the constraints of `PointsLedger.balance` and `PointsLedger.customer_id` as defined in data-model.md; do not restate them here
- [ ] T005 Add `__str__` and `__repr__` to the Money value object in src/models/money.py

---

## Phase 3: User Story 1 - Earn points on an order (Priority: P1) 🎯 MVP

**Goal**: A customer earns one point per euro spent

**Independent Test**: Place an order of 120 EUR and see 120 points

### Tests for User Story 1 (OPTIONAL - only if tests requested) ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T006 [P] [US1] Contract test for POST /orders in tests/contract/test_orders_points.py

### Implementation for User Story 1

- [ ] T007 [P] [US1] Create PointsLedger model in src/models/points_ledger.py
- [ ] T008 [US1] Implement PointsService in src/services/points.py (depends on T007)

**Checkpoint**: At this point, User Story 1 should be fully functional and testable independently

---

## Phase 4: Polish & Cross-Cutting Concerns

- [ ] T009 Run quickstart.md validation
