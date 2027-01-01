# Feature Specification: Bike catalogue

**Feature Branch**: `001-catalogue`

**Created**: 2027-01-01

**Status**: Draft

**Input**: User description: "Bike catalogue"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Browse the bikes (Priority: P1)

A visitor opens the shop and sees every bike of the spring range with its price and frame sizes.

**Why this priority**: Without a list there is nothing to buy.

**Independent Test**: Open the listing page and find every bike of the spring range on it.

**Acceptance Scenarios**:

1. **Given** the spring range is loaded, **When** a visitor opens the listing page, **Then** each bike shows with its name, price and sizes

---

### User Story 2 - Filter by frame size (Priority: P2)

A visitor picks a frame size and sees only the bikes that come in it.

**Why this priority**: Most visitors know their size and skip the rest.

**Independent Test**: Pick a size and check that every bike left on the page comes in it.

**Acceptance Scenarios**:

1. **Given** the listing page is open, **When** a visitor picks the size M, **Then** only bikes sold in M stay on the page

---

### Edge Cases

- What happens when no bike comes in the chosen size?

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST list every bike of the current range
- **FR-002**: Visitors MUST be able to filter the list by frame size

### Key Entities *(include if feature involves data)*

- **Bike**: A model in the range: name, price, the sizes it comes in
- **Size**: A frame size a bike is sold in

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A visitor finds the bikes in their size in under a minute

## Assumptions

- The range has about 40 bikes, so the list needs no pages
