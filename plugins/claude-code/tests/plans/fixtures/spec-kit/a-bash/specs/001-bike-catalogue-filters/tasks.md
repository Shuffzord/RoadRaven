---

description: "Task list template for feature implementation"
---

# Tasks: Bike catalogue with filters

**Input**: Design documents from `/specs/001-bike-catalogue-filters/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

**Tests**: Tests were requested in the feature specification.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Path Conventions

- **Single project**: `src/`, `tests/` at repository root

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create project structure per implementation plan
- [X] T002 Initialize Python project with FastAPI dependencies in pyproject.toml
- [X] T003 [P] Configure linting and formatting tools in ruff.toml

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T004 Setup database schema and migrations framework in src/db/schema.py
- [X] T005 [P] Setup API routing and middleware structure in src/api/app.py

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - Browse the catalogue (Priority: P1) 🎯 MVP

**Goal**: A visitor sees every bike in the spring range

**Independent Test**: Open the listing page and count the bikes

### Tests for User Story 1 (OPTIONAL - only if tests requested) ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [X] T006 [P] [US1] Contract test for GET /bikes in tests/contract/test_bikes.py
- [X] T007 [P] [US1] Integration test for the listing page in tests/integration/test_listing.py

### Implementation for User Story 1

- [X] T008 [P] [US1] Create Bike model in src/models/bike.py
- [X] T009 [P] [US1] Create Size model in src/models/size.py
- [X] T010 [US1] Implement CatalogueService in src/services/catalogue.py (depends on T008, T009)
- [X] T011 [US1] Implement GET /bikes in src/api/bikes.py

**Checkpoint**: At this point, User Story 1 should be fully functional and testable independently

---

## Phase 4: User Story 2 - Filter by frame size (Priority: P2)

**Goal**: A visitor narrows the list to one frame size

**Independent Test**: Pick size M and see only size M bikes

### Implementation for User Story 2

- [X] T012 [US2] Add the size filter to CatalogueService in src/services/catalogue.py
- [X] T013 [US2] Add the size query parameter to GET /bikes in src/api/bikes.py

**Checkpoint**: At this point, User Stories 1 AND 2 should both work independently

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [X] T014 [P] Documentation updates in docs/
- [X] T015 Run quickstart.md validation

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories
- **User Stories (Phase 3+)**: All depend on Foundational phase completion
- **Polish (Final Phase)**: Depends on all desired user stories being complete

### User Story Dependencies

- **User Story 1 (P1)**: Can start after Foundational (Phase 2) - No dependencies on other stories
- **User Story 2 (P2)**: Can start after Foundational (Phase 2) - May integrate with US1 but should be independently testable

### Parallel Opportunities

- All Setup tasks marked [P] can run in parallel
- All tests for a user story marked [P] can run in parallel

---

## Parallel Example: User Story 1

```bash
# Launch all tests for User Story 1 together (if tests requested):
Task: "Contract test for GET /bikes in tests/contract/test_bikes.py"
Task: "Integration test for the listing page in tests/integration/test_listing.py"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational (CRITICAL - blocks all stories)
3. Complete Phase 3: User Story 1
4. **STOP and VALIDATE**: Test User Story 1 independently
5. Deploy/demo if ready

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps task to specific user story for traceability
- Commit after each task or logical group
