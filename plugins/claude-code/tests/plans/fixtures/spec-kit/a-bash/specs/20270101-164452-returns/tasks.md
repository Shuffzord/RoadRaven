---

description: "Task list template for feature implementation"
---

# Tasks: Handle returns

**Input**: Design documents from `/specs/20270101-164452-returns/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create the returns package in src/returns/__init__.py

---

## Phase 2: User Story 1 - Ask for a return (Priority: P1) 🎯 MVP

**Goal**: A customer asks to return a bike within 30 days

**Independent Test**: Ask for a return on a delivered order and get a label

### Implementation for User Story 1

- [ ] T002 [P] [US1] Create ReturnRequest model in src/models/return_request.py
- [ ] T003 [US1] Implement POST /returns in src/api/returns.py
