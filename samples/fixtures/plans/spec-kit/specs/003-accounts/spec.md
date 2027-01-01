# Feature Specification: Customer accounts

**Feature Branch**: `003-accounts`

**Created**: 2027-01-01

**Status**: Draft

**Input**: User description: "Customer accounts"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in by email link (Priority: P1)

A customer asks for a sign-in link, opens it from the email and is signed in.

**Why this priority**: Everything else in an account needs a signed-in customer.

**Independent Test**: Ask for a link, open it, and see the account page.

**Acceptance Scenarios**:

1. **Given** a customer with an order, **When** they open the sign-in link from the email, **Then** they are signed in

---

### User Story 2 - See past orders (Priority: P2)

A signed-in customer sees the orders made with their email address.

**Why this priority**: It is the first thing customers ask the shop for.

**Independent Test**: Sign in and find last month's order in the list.

**Acceptance Scenarios**:

1. **Given** a signed-in customer with two orders, **When** they open the orders page, **Then** both orders are listed, newest first

---

### Edge Cases

- What happens when a sign-in link is opened twice?

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST sign a customer in by a link sent to their email address
- **FR-002**: Customers MUST be able to see their past orders

### Key Entities *(include if feature involves data)*

- **Customer**: A person who has ordered, known by email address

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A customer is signed in within a minute of asking for a link

## Assumptions

- An order made before accounts existed belongs to the customer with the same email address
