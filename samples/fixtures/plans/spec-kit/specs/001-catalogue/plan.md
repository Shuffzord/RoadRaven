# Implementation Plan: Bike catalogue

**Branch**: `001-catalogue` | **Date**: 2027-01-01 | **Spec**: [spec.md](./spec.md)

**Note**: This template is filled in by the `/speckit-plan` command; its definition describes the execution workflow.

## Summary

List the bikes of the spring range and let a visitor narrow the list to a frame size. The range is loaded once from a file the shop keeps.

## Technical Context

**Language/Version**: TypeScript 5

**Primary Dependencies**: React, Express

**Storage**: PostgreSQL

**Testing**: Vitest

**Target Platform**: Web browsers, Linux server

**Project Type**: web-service

**Performance Goals**: A page shows in under a second

**Constraints**: Works on a phone

**Scale/Scope**: One shop, about 40 bikes

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

The constitution is still the template, so it sets no gates.

## Project Structure

### Documentation (this feature)

```text
specs/001-catalogue/
├── plan.md              # This file (/speckit-plan command output)
├── spec.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
src/
├── db/
└── pages/
```

**Structure Decision**: Single project, under `src/` at the repository root.
