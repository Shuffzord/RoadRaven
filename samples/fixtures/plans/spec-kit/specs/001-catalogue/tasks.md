---

description: "Task list template for feature implementation"
---

# Tasks: Bike catalogue

**Input**: Design documents from `/specs/001-catalogue/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: The feature specification asks for no test tasks.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create the catalogue module in src/catalogue/index.ts

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

- [X] T002 Create the bike and size tables in src/db/migrations/001_bikes.sql
- [X] T003 [P] Load the spring range from data/spring-range.csv in src/db/seed.ts

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - Browse the bikes (Priority: P1) 🎯 MVP

**Goal**: A visitor opens the shop and sees every bike of the spring range with its price and frame sizes.

**Independent Test**: Open the listing page and find every bike of the spring range on it.

### Implementation for User Story 1

- [X] T004 [US1] Build the listing page in src/pages/bikes.tsx

**Checkpoint**: At this point, User Story 1 should be fully functional and testable independently

---

## Phase 4: User Story 2 - Filter by frame size (Priority: P2)

**Goal**: A visitor picks a frame size and sees only the bikes that come in it.

**Independent Test**: Pick a size and check that every bike left on the page comes in it.

### Implementation for User Story 2

- [X] T005 [US2] Filter by frame size in src/pages/bikes.tsx

**Checkpoint**: At this point, User Story 2 should be fully functional and testable independently

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [X] T006 Run quickstart.md validation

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
