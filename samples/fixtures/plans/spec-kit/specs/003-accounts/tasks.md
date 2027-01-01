---

description: "Task list template for feature implementation"
---

# Tasks: Customer accounts

**Input**: Design documents from `/specs/003-accounts/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: The feature specification asks for no test tasks.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [ ] T001 Create the accounts module in src/accounts/index.ts

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

- [ ] T002 Create the customer table in src/db/migrations/003_customers.sql

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - Sign in by email link (Priority: P1) 🎯 MVP

**Goal**: A customer asks for a sign-in link, opens it from the email and is signed in.

**Independent Test**: Ask for a link, open it, and see the account page.

### Implementation for User Story 1

- [ ] T003 [P] [US1] Send the sign-in link in src/services/sign-in.ts
- [ ] T004 [US1] Sign in from the link in src/pages/sign-in.tsx

**Checkpoint**: At this point, User Story 1 should be fully functional and testable independently

---

## Phase 4: User Story 2 - See past orders (Priority: P2)

**Goal**: A signed-in customer sees the orders made with their email address.

**Independent Test**: Sign in and find last month's order in the list.

### Implementation for User Story 2

- [ ] T005 [US2] Show past orders in src/pages/orders.tsx

**Checkpoint**: At this point, User Story 2 should be fully functional and testable independently

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [ ] T006 Run quickstart.md validation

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
