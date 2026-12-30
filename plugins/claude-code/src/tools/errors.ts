// Phase 6 D-11/D-12/D-13 — single source of truth for agent-side error codes.
// Values are STRING LITERALS, not numbers (RESEARCH §9: deviates from JSON-RPC 2.0 number codes
// in favour of agent-readable strings). Mirror MUST stay in sync with the renderer + Bun handlers.
//
// Downstream plans (06-03 agentRequestHandler, 06-04 agentRpcHandler) MUST import from this file
// rather than redeclaring the taxonomy. Test 1 in agent-contracts.test.ts pins the count at 23
// (13 originals + invalid_input from WR-01 + autosave_timeout from WR-04 + stale_write from
// v0.7 CONC-01 + batch_validation_failed from v0.7 Phase 2 batch updateNodes + duplicate_id
// from v0.7 Phase 4 caller-supplied createNode ids + result_too_large from v0.9.2, raised by
// the plugin's tool-result size guard only + version_mismatch from v0.9.3, raised by the
// plugin only, for an app too old for a tool or an option + invalid_git from v0.9.3, raised by
// createNode for a bad git link value, naming the field and the value; then proof_required and
// check_locked, raised by the renderer for node checks: docs/node-proof.md).
export const AGENT_ERROR_CODES = [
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
] as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

/** Convenience type for structured error returns from Bun → MCP plugin layer. */
export interface AgentErrorPayload {
	code: AgentErrorCode;
	message: string;
	hint?: string;
	data?: unknown;
}
