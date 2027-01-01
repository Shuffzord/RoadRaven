---

description: "Task list template for feature implementation"
---

# Tasks: Invoices

**Input**: Design documents from `/specs/billing/002-invoices/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Create the invoices package in src/invoices/index.ts

---

## Phase 2: User Story 1 - Download an invoice (Priority: P1) 🎯 MVP

**Goal**: A customer downloads the invoice of an order as PDF

**Independent Test**: Open a past order and download its PDF

### Implementation for User Story 1

- [X] T002 [P] [US1] Create Invoice model in src/models/invoice.ts
- [X] T003 [US1] Implement GET /orders/:id/invoice in src/api/invoices.ts
