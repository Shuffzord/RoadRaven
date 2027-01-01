# Roadmap: Trail Log

## Overview

A small app for logging hikes: record a trail, attach photos, share a summary.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Trail records** - Create, edit and list hikes (completed 2027-01-01)
- [ ] **Phase 2: Photo attachments** - Attach photos to a hike
- [ ] **Phase 02.1: Fix date parsing**
- [ ] **Phase 3: Share summary** - Share a hike as a public page
- [ ] **Phase 4: Offline maps**

## Phase Details

### Phase 1: Trail records
**Goal**: A hiker can create, edit and list hikes
**Depends on**: Nothing (first phase)
**Requirements**: REC-01, REC-02
**Success Criteria** (what must be TRUE):
  1. User can create a hike with a name and a date
  2. User can see all hikes in a list
**Plans**: 2/2 plans complete

Plans:
- [x] 01-01-PLAN.md — Hike data model and storage
- [x] 01-02-PLAN.md — Create, edit and list screens

### Phase 2: Photo attachments
**Goal**: A hiker can attach photos to a hike
**Depends on**: Phase 1
**Requirements**: PHO-01
**Success Criteria** (what must be TRUE):
  1. User can attach a photo to a hike
**Plans**: 1/2 plans executed

Plans:
- [x] 02-01-PLAN.md — Photo upload
- [ ] 02-02-PLAN.md — Photo gallery on a hike

### Phase 02.1: Fix date parsing (INSERTED)

**Goal:** [Urgent work - to be planned]
**Requirements**: TBD
**Depends on:** Phase 2
**Plans:** 0/1 plans executed

Plans:
- [ ] 02.1-01-PLAN.md — Fix date parsing of imported hikes

### Phase 3: Share summary
**Goal**: A hiker can share a hike as a public page
**Depends on**: Phase 2
**Requirements**: SHA-01
**Success Criteria** (what must be TRUE):
  1. User can open a public link to a hike
**Plans**: 0/1 plans executed
- [ ] 03-01-PLAN.md

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 2.1 → 3 → 4

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Trail records | 2/2 | Complete    | 2027-01-01 |
| 2. Photo attachments | 1/2 | In Progress | - |
| 2.1. Fix date parsing | 0/1 | Planned     | - |
| 3. Share summary | 0/1 | Planned     | - |
| 4. Offline maps | 0/0 | Not started | - |

### Phase 4: Offline maps

**Goal:** [To be planned]
**Requirements**: TBD
**Depends on:** Phase 3
**Plans:** 0 plans

Plans:
- [ ] TBD (run /gsd-plan-phase 4 to break down)

## Backlog

### Phase 999.1: Export hikes as GPX (BACKLOG)

**Goal:** [Captured for future planning]
**Requirements:** TBD
**Plans:** 0 plans

Plans:
- [ ] TBD (promote with /gsd:review-backlog when ready)
