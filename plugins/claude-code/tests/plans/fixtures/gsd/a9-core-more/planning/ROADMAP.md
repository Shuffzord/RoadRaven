# Roadmap: Trail Log

## Overview

A small app for logging hikes: record a trail, attach photos, share a summary.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [ ] **Phase 1: Trail records** - Create, edit and list hikes
- [ ] **Phase 2: Photo attachments** - Attach photos to a hike
- [ ] **Phase 3: Share summary** - Share a hike as a public page

## Phase Details

### Phase 1: Trail records
**Goal**: A hiker can create, edit and list hikes
**Depends on**: Nothing (first phase)
**Requirements**: REC-01, REC-02
**Success Criteria** (what must be TRUE):
  1. User can create a hike with a name and a date
  2. User can see all hikes in a list
**Plans**: 2/2 plans executed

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
- [ ] 02-02-PLAN.md — Photo gallery, first cut
- [ ] 02-03-PLAN.md — Photo gallery on a hike

### Phase 3: Share summary
**Goal**: A hiker can share a hike as a public page
**Depends on**: Phase 2
**Requirements**: SHA-01
**Success Criteria** (what must be TRUE):
  1. User can open a public link to a hike
**Plans**: 0/2 plans executed
- [ ] 03-01-public-page-PLAN.md
- [ ] 3-PLAN-02-share-link.md

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Trail records | 2/2 | In Progress | - |
| 2. Photo attachments | 1/2 | In Progress | - |
| 3. Share summary | 0/2 | Planned     | - |
