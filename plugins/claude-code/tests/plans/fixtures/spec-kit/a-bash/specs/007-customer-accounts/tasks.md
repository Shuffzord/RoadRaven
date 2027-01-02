---

description: "Task list template for feature implementation"
---

# Tasks: Customer accounts

**Input**: Design documents from `/specs/007-customer-accounts/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [ ] T001 Create the accounts package in src/accounts/__init__.py

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

- [ ] T002 Create the Customer table migration in src/db/migrations/007_customer.py

---

## Phase 3: User Story 1 - Sign in by email link (Priority: P1) 🎯 MVP

**Goal**: A customer signs in with a link sent by email

**Independent Test**: Ask for a link, open it, see the account page

### Implementation for User Story 1

- [ ] T003 [P] [US1] Create Customer model in src/models/customer.py
- [ ] T004 [US1] Implement sign-in link in src/services/signin.py

---

## Phase 4: User Story 2 - See past orders (Priority: P2)

**Goal**: A signed-in customer sees past orders

**Independent Test**: Sign in and see the order placed last week

### Implementation for User Story 2

- [ ] T005 [US2] Implement GET /account/orders in src/api/account.py
