# Feature Specification: Checkout

**Feature Branch**: `002-checkout`

**Created**: 2027-01-01

**Status**: Draft

**Input**: User description: "Checkout with card payments"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Keep a basket (Priority: P1)

A visitor adds bikes to a basket and finds them there on the next visit.

**Why this priority**: A basket that forgets loses the sale.

**Independent Test**: Add a bike, close the tab, come back: the bike is still in the basket.

**Acceptance Scenarios**:

1. **Given** a bike is in the basket, **When** the visitor comes back the next day, **Then** the basket still holds the bike

---

### User Story 2 - Pay by card (Priority: P2)

A visitor pays for the basket by card and gets a receipt by email.

**Why this priority**: Paying is what the basket is for, and it can be built once the basket works.

**Independent Test**: Pay with a test card and find the receipt in the inbox.

**Acceptance Scenarios**:

1. **Given** a basket with one bike, **When** the visitor pays with a valid card, **Then** the order is stored and a receipt is sent

---

### Edge Cases

- What happens when the card is declined?

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST keep a basket between visits
- **FR-002**: Visitors MUST be able to pay for the basket by card
- **FR-003**: System MUST email a receipt for every payment

### Key Entities *(include if feature involves data)*

- **Basket**: The bikes a visitor has chosen, kept between visits
- **Payment**: A card payment for a basket, with its receipt

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Nine in ten visitors who start paying finish in under two minutes

## Assumptions

- Card payments go through the payment provider the shop already has a contract with
