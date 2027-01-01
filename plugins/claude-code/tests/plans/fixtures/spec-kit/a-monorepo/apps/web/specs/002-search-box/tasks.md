---

description: "Task list template for feature implementation"
---

# Tasks: Search box

**Input**: Design documents from `/specs/002-search-box/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

## Phase 1: Setup (Shared Infrastructure)

- [ ] T001 Create the module in src/search/index.ts
- [ ] T002 [P] Add the fixtures in tests/search/fixtures.ts

---

## Phase 2: User Story 1 - Search box (Priority: P1) 🎯 MVP

**Goal**: Search box works end to end

### Implementation for User Story 1

- [ ] T003 [US1] Implement the handler in src/search/handler.ts
- [ ] T004 [US1] Wire the route in src/search/routes.ts
