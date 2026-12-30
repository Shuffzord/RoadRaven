// Phase 6 contract tests — frozen at 6 cases. Anti-sprawl: every test pins one
// public-API truth that downstream plans (06-02..06-06) build on. Adding a sixth
// case for "completeness" violates the test budget — split into a follow-up plan instead.
import { describe, expect, it } from "vitest";
import { agentToolCallback } from "../src/tools/agentToolCallback";
import { AGENT_ERROR_CODES, type AgentErrorCode } from "../src/tools/errors";
import {
	CreateNodeInputSchema,
	DeleteNodeInputSchema,
	FindNodesInputSchema,
	UpdateNodeMetadataInputSchema,
	UpdateNodesInputSchema,
} from "../src/tools/schemas";

describe("AgentErrorCode enum (RESEARCH §9 / D-11/D-12/D-13 + WR-01/WR-04)", () => {
	it("contains exactly 23 codes: 13 originals + invalid_input (WR-01) + autosave_timeout (WR-04) + stale_write (v0.7 CONC-01) + batch_validation_failed (v0.7 Phase 2) + duplicate_id (v0.7 Phase 4) + result_too_large (v0.9.2) + version_mismatch + invalid_git (v0.9.3) + proof_required + check_locked (node checks)", () => {
		const expected = new Set<AgentErrorCode>([
			"app_not_running",
			"no_file_loaded",
			"node_not_found",
			"cascade_required",
			"cannot_delete_last_root",
			"path_not_permitted",
			"cross_ref_boundary",
			"move_would_create_cycle",
			"file_read_error",
			"save_error",
			"agent_api_disabled",
			"unknown_tool",
			"internal_error",
			"invalid_input",
			"autosave_timeout",
			"stale_write",
			"batch_validation_failed",
			"duplicate_id",
			"result_too_large",
			"version_mismatch",
			"invalid_git",
			"proof_required",
			"check_locked",
		] as const);
		expect(new Set(AGENT_ERROR_CODES)).toEqual(expected);
		expect(AGENT_ERROR_CODES.length).toBe(23);
	});
});

describe("FindNodesInputSchema (D-03 AND-combined filter)", () => {
	it("accepts every D-03 field as optional and rejects type-mismatched inputs", () => {
		// Empty object is valid (D-03: every field optional)
		expect(FindNodesInputSchema.safeParse({}).success).toBe(true);
		// All 6 fields populated is valid
		const full = {
			titleContains: "auth",
			status: "in-progress",
			type: "milestone",
			metaKey: "owner",
			metaValue: "alice",
			parentId: "00000000-0000-0000-0000-000000000000",
		};
		expect(FindNodesInputSchema.safeParse(full).success).toBe(true);
		// titleContains must be a string (rejects number)
		expect(FindNodesInputSchema.safeParse({ titleContains: 42 }).success).toBe(
			false,
		);
		// parentId is a permissive id string (RESEARCH §2.1 — Phase 4 allows
		// non-UUID ids for user-authored schemas). Non-empty strings pass.
		expect(FindNodesInputSchema.safeParse({ parentId: "task-1" }).success).toBe(
			true,
		);
		// Empty parentId is rejected (.min(1)).
		expect(FindNodesInputSchema.safeParse({ parentId: "" }).success).toBe(
			false,
		);
	});

	it("accepts a status string or non-empty list and omitNotes; rejects an empty or non-string list", () => {
		const ok = (v: unknown) => FindNodesInputSchema.safeParse(v).success;
		expect(ok({ status: "blocked" })).toBe(true);
		expect(ok({ status: ["in-progress", "blocked"] })).toBe(true);
		expect(ok({ omitNotes: true })).toBe(true);
		expect(ok({ status: [] })).toBe(false);
		expect(ok({ status: [1] })).toBe(false);
	});
});

describe("UpdateNodeMetadataInputSchema (D-04 PATCH semantics: null = delete)", () => {
	it("accepts patch values of null and any unknown shape, keyed by string", () => {
		const ok1 = UpdateNodeMetadataInputSchema.safeParse({
			nodeId: "00000000-0000-0000-0000-000000000000",
			patch: { priority: "P0", owner: null, count: 5 }, // null = delete owner
		});
		expect(ok1.success).toBe(true);
		// patch is required (cannot be undefined)
		const ok2 = UpdateNodeMetadataInputSchema.safeParse({
			nodeId: "00000000-0000-0000-0000-000000000000",
		});
		expect(ok2.success).toBe(false);
	});
});

describe("agent mutation status schemas", () => {
	it("take any non-empty status string; the app checks it against the open roadmap", () => {
		expect(
			CreateNodeInputSchema.safeParse({
				parentId: "parent",
				title: "Child",
				status: "custom",
			}).success,
		).toBe(true);
		expect(
			UpdateNodesInputSchema.safeParse({
				updates: [{ nodeId: "node", status: "" }],
			}).success,
		).toBe(false);
	});
});

describe("UpdateNodesInputSchema notesMode", () => {
	it("is replace, append or omitted, and is kept", () => {
		const parse = (notesMode?: string) =>
			UpdateNodesInputSchema.safeParse({
				updates: [{ nodeId: "a", notes: "n", notesMode }],
			});
		expect(parse().success).toBe(true);
		expect(parse("replace").success).toBe(true);
		expect(parse("append").data?.updates[0]?.notesMode).toBe("append");
		expect(parse("prepend").success).toBe(false);
	});
});

describe("DeleteNodeInputSchema (D-11 cascade gate)", () => {
	it("makes cascade an optional boolean (omitted = false at runtime per D-11)", () => {
		expect(
			DeleteNodeInputSchema.safeParse({
				nodeId: "00000000-0000-0000-0000-000000000000",
			}).success,
		).toBe(true);
		expect(
			DeleteNodeInputSchema.safeParse({
				nodeId: "00000000-0000-0000-0000-000000000000",
				cascade: true,
			}).success,
		).toBe(true);
		expect(
			DeleteNodeInputSchema.safeParse({
				nodeId: "00000000-0000-0000-0000-000000000000",
				cascade: "yes",
			}).success,
		).toBe(false);
	});
});

describe("agentToolCallback (RESEARCH §9 MCP-result shape)", () => {
	it("returns success as { content:[{type:'text',text:JSON}] } and errors as { content, isError:true }", async () => {
		// Stub wsClient: success path
		const wsOk = {
			request: async () => ({ tree: "ok-data" }) as unknown,
		};
		const okCb = agentToolCallback("getRoadmap", wsOk);
		const okResult = await okCb({ irrelevant: true });
		expect(okResult.isError).toBeFalsy();
		expect(okResult.content[0].type).toBe("text");
		expect(okResult.content[0].text).toContain("ok-data");

		// Stub wsClient: error path with a code+hint+data (RESEARCH §9 shape;
		// v0.7 Phase 2 renders structured `data` so agents can recover from
		// stale_write / batch_validation_failed without a re-read)
		const wsErr = {
			request: async () => {
				const e = new Error("Node 'x' not found.") as Error & {
					code?: string;
					hint?: string;
					data?: unknown;
				};
				e.code = "node_not_found";
				e.hint = "Call getRoadmap or findNodes to discover node IDs.";
				e.data = { currentRevision: 7 };
				throw e;
			},
		};
		const errCb = agentToolCallback("getNode", wsErr);
		const errResult = await errCb({ nodeId: "x" });
		expect(errResult.isError).toBe(true);
		// Format from RESEARCH §9: `Error (${code}): ${message}${hint ? ` ${hint}` : ""}`
		expect(errResult.content[0].text).toContain("(node_not_found)");
		expect(errResult.content[0].text).toContain("Node 'x' not found.");
		expect(errResult.content[0].text).toContain("Call getRoadmap");
		expect(errResult.content[0].text).toContain('"currentRevision":7');
	});
});

// INTENTIONALLY 6 TESTS. Do not add more in this plan. The transport, gate, dispatcher,
// and store-action contracts are tested in 06-02 (3 tests), 06-03 (6 tests), 06-04 (5-7 tests).
