---
title: Home
nav_order: 1
layout: default
---

# RoadRaven

A keyboard-first desktop editor for visual roadmap trees. Built on
[Electrobun](https://blackboard.sh/electrobun/) (not Electron); runtime is Bun.

## Quick links

| What | Where |
|------|-------|
| Install (Windows + Linux) | [README — install](https://github.com/Shuffzord/RoadRaven#install) |
| **Connect an MCP host** (Claude Code, OpenCode, etc.) | [MCP install guide](mcp-install.html) |
| See, and try, a done with proof | [Node checks: a true story, and one to try](node-checks.html) |
| Node checks: every option and the threat model | [Node checks and proof](node-proof.html) |
| Show spec-kit, GSD, BMAD, Task Master, Backlog.md or checklist plans | [Plan readers](plan-readers.html) |
| Architecture overview | [Architecture](architecture-overview.html) |
| Local development | [Development guide](development-guide.html) |
| RPC contract reference | [RPC and IPC](rpc-and-ipc.html) |
| Design system + tokens | [Design system](design-system.html) |
| Structured logging | [Logging](logging.html) |
| **Build a producer for the Event API** | [Plugin authoring guide](plugin-authoring.html) |

## What's in v1

- Keyboard-first roadmap editor (read + write)
- JSON schema-driven node types and statuses
- Live status updates from external producers via WebSocket Event API
- Reference Event Producer: `@roadraven/mcp`
   — MCP wrapper for Claude Code and any other MCP host (npm publish pending
   — see [Packages on npm](#packages-on-npm) below)

## What's NOT in v1 (deferred to v1.1+)

- Canary release channel
- `@roadraven/react` component package
- Smart-adapter Plugin System (the in-app `RoadmapPlugin` host)
- Code signing (Authenticode / GPG / notarization)

See the [README — feature status](https://github.com/Shuffzord/RoadRaven#feature-status)
for the full v1 vs. v1.1 split.

## Packages on npm

> `@roadraven/mcp` is [on npm](https://www.npmjs.com/package/@roadraven/mcp)
> (pin the version matching your app, e.g. `@roadraven/mcp@0.9.6`);
> `@roadraven/core` is not published yet — see the main README's
> [Packages](https://github.com/Shuffzord/RoadRaven#packages-for-producers-and-library-consumers)
> section.

- `@roadraven/core` — Zod schemas + types (zero desktop deps)
- `@roadraven/mcp` — MCP wrapper that lets Claude Code (and any MCP host)
   push live updates to a running app; see the
   [MCP install guide](mcp-install.html)
