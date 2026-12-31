// Phase 6 Plan 06-03 — Bun-side gate layer tests.
// 6 tests, anti-sprawl: one per gate, plus happy-path. Cross-ref-boundary gate
// exists in source but is asserted by grep (not test); rationale: scaffold flow
// never crosses $ref boundaries — UAT in 06-06 covers it.
import {
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRequest } from "../../../src/bun/eventSchema";

// Mock the OUTBOUND boundary modules. Internal helpers stay real.
vi.mock("../../../src/bun/settings", () => ({
	loadSettings: vi.fn(() => ({})), // default: kill-switch absent → enabled
}));
vi.mock("../../../src/bun/saveFile", () => ({
	isPathWithinMainDir: vi.fn(() => true),
	pushDialogAllowlistPath: vi.fn(),
	getCachedMainPath: vi.fn(() => null), // default: no main file → no fallback
	setCachedMainPath: vi.fn(),
	clearCachedMainPath: vi.fn(),
}));
vi.mock("../../../src/bun/platform/window", () => ({
	activateMainWindow: vi.fn(),
}));
vi.mock("../../../src/bun/refMap", () => ({
	getOwnership: vi.fn(() => new Map<string, string>()), // CR-03: real Map default
	setOwnership: vi.fn(),
}));

import { agentRequestHandler } from "../../../src/bun/agentRequestHandler";
import { validateToolInput } from "../../../src/bun/agentToolSchemas";
import { activateMainWindow } from "../../../src/bun/platform/window";
import { getOwnership, setOwnership } from "../../../src/bun/refMap";
import {
	getCachedMainPath,
	isPathWithinMainDir,
	pushDialogAllowlistPath,
} from "../../../src/bun/saveFile";
import { loadSettings } from "../../../src/bun/settings";

function makeWs() {
	const sent: string[] = [];
	const ws = {
		data: {
			id: "test",
			source: "claude-code",
			version: "0.1.0",
			helloAt: 0,
			connectedAt: 0,
		},
		send: vi.fn((s: string) => {
			sent.push(s);
		}),
	};
	return { ws: ws as never, sent };
}

function makeRequest(
	method: string,
	params: Record<string, unknown>,
): AgentRequest {
	return { type: "request", id: `req-${method}`, method, params };
}

function makeMainWindow(
	handler: (params: {
		tool: string;
		args: Record<string, unknown>;
	}) => Promise<unknown>,
) {
	return {
		webview: {
			rpc: {
				request: { agentRequest: vi.fn(handler as never) },
			},
		},
	} as never;
}

describe("agentRequestHandler — kill-switch (RESEARCH §13)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});
	afterEach(() => {
		vi.clearAllMocks();
	});

	it("returns agent_api_disabled when agentApi.enabled === false (T1)", async () => {
		vi.mocked(loadSettings).mockReturnValue({ agentApi: { enabled: false } });
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => {
			throw new Error("should not be called");
		});
		await agentRequestHandler(ws, makeRequest("getRoadmap", {}), mainWindow);
		expect(sent.length).toBe(1);
		const env = JSON.parse(sent[0]);
		expect(env.type).toBe("response");
		expect(env.id).toBe("req-getRoadmap");
		expect(env.error.code).toBe("agent_api_disabled");
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).not.toHaveBeenCalled();
	});
});

describe("agentRequestHandler — path-allowlist (D-13)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("saveFileAs returns path_not_permitted when isPathWithinMainDir is false (T2)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		vi.mocked(isPathWithinMainDir).mockReturnValue(false);
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: { ok: true },
		}));
		await agentRequestHandler(
			ws,
			makeRequest("saveFileAs", { path: "/etc/passwd" }),
			mainWindow,
		);
		expect(sent.length).toBe(1);
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("path_not_permitted");
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).not.toHaveBeenCalled();
	});

	it("openFile returns path_not_permitted when isPathWithinMainDir is false (T3)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		vi.mocked(isPathWithinMainDir).mockReturnValue(false);
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({ ok: true, data: {} }));
		await agentRequestHandler(
			ws,
			makeRequest("openFile", { path: "/etc/shadow" }),
			mainWindow,
		);
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("path_not_permitted");
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).not.toHaveBeenCalled();
	});
});

describe("agentRequestHandler — cascade gate (D-11) end-to-end", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("forwards deleteNode to renderer; renderer-returned cascade_required is sent back as ws envelope (T4)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: false,
			error: "Node has 3 children. Pass cascade:true to delete subtree.",
			code: "cascade_required",
			data: { childCount: 3 },
		}));
		await agentRequestHandler(
			ws,
			makeRequest("deleteNode", {
				nodeId: "00000000-0000-0000-0000-000000000000",
			}),
			mainWindow,
		);
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).toHaveBeenCalledOnce();
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("cascade_required");
		expect(env.error.data).toEqual({ childCount: 3 });
	});
});

describe("agentRequestHandler — happy path", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("forwards method+params to mainWindow.webview.rpc.request.agentRequest and sends back result (T5)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async ({ tool, args }) => {
			expect(tool).toBe("getRoadmap");
			expect(args).toEqual({});
			return { ok: true, data: { schema: { id: "root" } } };
		});
		await agentRequestHandler(ws, makeRequest("getRoadmap", {}), mainWindow);
		const env = JSON.parse(sent[0]);
		expect(env.type).toBe("response");
		expect(env.id).toBe("req-getRoadmap");
		expect(env.result).toEqual({ schema: { id: "root" } });
		expect(env.error).toBeUndefined();
	});
});

describe("agentRequestHandler — unknown method passthrough", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("does NOT short-circuit unknown methods; renderer returns unknown_tool which Bun forwards (T6)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: false,
			error: "Unknown agent tool: 'foobar'.",
			code: "unknown_tool",
			hint: "Update the plugin to a version that matches the app.",
		}));
		await agentRequestHandler(ws, makeRequest("foobar", {}), mainWindow);
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).toHaveBeenCalledWith({
			tool: "foobar",
			args: {},
		});
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("unknown_tool");
	});
});

// WR-02 (06-REVIEW): pushDialogAllowlistPath must run only AFTER the renderer
// reports success. Doing it during gate-check would pollute the allowlist with
// paths the agent never managed to actually open (file missing, JSON broken),
// giving the agent quiet write access via later saveFile calls.
describe("agentRequestHandler — deferred path allowlist (WR-02)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("openFile that fails (renderer returns ok:false) does NOT allowlist the path", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		vi.mocked(isPathWithinMainDir).mockReturnValue(true);
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: false,
			error: "Failed to read file.",
			code: "file_read_error",
		}));
		await agentRequestHandler(
			ws,
			makeRequest("openFile", { path: "/main/missing.json" }),
			mainWindow,
		);
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("file_read_error");
		// Critical: allowlist push did NOT happen on failed openFile.
		expect(pushDialogAllowlistPath).not.toHaveBeenCalled();
	});

	it("openFile that succeeds DOES allowlist the path", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		vi.mocked(isPathWithinMainDir).mockReturnValue(true);
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: { filePath: "/main/ok.json" },
		}));
		await agentRequestHandler(
			ws,
			makeRequest("openFile", { path: "/main/ok.json" }),
			mainWindow,
		);
		const env = JSON.parse(sent[0]);
		expect(env.result).toEqual({ filePath: "/main/ok.json" });
		expect(pushDialogAllowlistPath).toHaveBeenCalledWith("/main/ok.json");
	});
});

// WR-01 (06-REVIEW): per-tool input validation rejects malformed args BEFORE
// they reach the renderer. The frame envelope schema (eventSchema.ts) only
// validates the wrapper; without per-tool checks a direct WS client could
// silently corrupt state via patch=null, position="first", patch=42, etc.
describe("agentRequestHandler — input validation (WR-01)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("updateNodeMetadata({patch: null}) returns invalid_input (WR-01)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: { ok: true },
		}));
		await agentRequestHandler(
			ws,
			makeRequest("updateNodeMetadata", {
				nodeId: "00000000-0000-0000-0000-000000000000",
				patch: null,
			}),
			mainWindow,
		);
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).not.toHaveBeenCalled();
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("invalid_input");
		expect(env.error.message).toContain("patch");
	});

	it('moveNode({position: "first"}) returns invalid_input — string position rejected (WR-01)', async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: { ok: true },
		}));
		// Malformed tools are asserted through the full gate.
		// fallow-ignore-next-line code-duplication
		await agentRequestHandler(
			ws,
			makeRequest("moveNode", {
				nodeId: "00000000-0000-0000-0000-000000000001",
				newParentId: "00000000-0000-0000-0000-000000000002",
				position: "first",
			}),
			mainWindow,
		);
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).not.toHaveBeenCalled();
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("invalid_input");
	});

	it("createNode without title returns invalid_input (WR-01)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: { nodeId: "x" },
		}));
		await agentRequestHandler(
			ws,
			makeRequest("createNode", {
				parentId: "00000000-0000-0000-0000-000000000001",
				// missing title
			}),
			mainWindow,
		);
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).not.toHaveBeenCalled();
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("invalid_input");
	});

	it("passes any status string for createNode, updateNodeStatus, and updateNodes to the renderer, which checks it against the open roadmap; an empty one is invalid_input", () => {
		for (const [method, params] of [
			["createNode", { parentId: "parent", title: "Child", status: "custom" }],
			["updateNodeStatus", { nodeId: "node", status: "custom" }],
			["updateNodes", { updates: [{ nodeId: "node", status: "custom" }] }],
		] as const) {
			expect(validateToolInput(method, params).ok).toBe(true);
		}
		for (const [method, params] of [
			["createNode", { parentId: "parent", title: "Child", status: "" }],
			["updateNodeStatus", { nodeId: "node", status: "" }],
			["updateNodes", { updates: [{ nodeId: "node", status: "" }] }],
		] as const) {
			expect(validateToolInput(method, params)).toMatchObject({
				ok: false,
				code: "invalid_input",
			});
		}
	});

	it("updateNodes keeps notesMode for the renderer and rejects an unknown mode", () => {
		const check = (notesMode: string) =>
			validateToolInput("updateNodes", {
				updates: [{ nodeId: "a", notes: "n", notesMode }],
			});
		expect(check("append")).toEqual({
			ok: true,
			data: { updates: [{ nodeId: "a", notes: "n", notesMode: "append" }] },
		});
		expect(check("prepend").ok).toBe(false);
	});

	// WR-01 forward-compat: tools not in the schema registry pass through
	// (lets new plugin versions ship tools the desktop hasn't seen yet —
	// the renderer returns unknown_tool for genuinely unknown methods).
	it("unknown method passes input validation (forward compat)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: false,
			error: "Unknown agent tool: 'futureTool'.",
			code: "unknown_tool",
		}));
		await agentRequestHandler(
			ws,
			makeRequest("futureTool", { whatever: 42 }),
			mainWindow,
		);
		// Validation passed (forward-compat); renderer rejected.
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("unknown_tool");
	});
});

// CR-03 (06-REVIEW): cross-ref boundary gate must NOT fail open for nodes
// missing from the ownership map. The original code returned silently when
// either side's owner was undefined; the fix records ownership on createNode
// and defaults missing entries to the cached main file when checking moveNode.
describe("agentRequestHandler — cross-ref boundary gate (CR-03)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("createNode: records ownership for the new node inheriting parent's owner (CR-03)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		// Parent is owned by /main.json. Render-side returns a new id.
		const ownership = new Map<string, string>([["parent-A", "/main.json"]]);
		vi.mocked(getOwnership).mockReturnValue(ownership);
		vi.mocked(getCachedMainPath).mockReturnValue("/main.json");
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: { nodeId: "new-child-1" },
		}));
		await agentRequestHandler(
			ws,
			makeRequest("createNode", { parentId: "parent-A", title: "Child" }),
			mainWindow,
		);
		// Successful response forwarded to client.
		const env = JSON.parse(sent[0]);
		expect(env.result).toEqual({ nodeId: "new-child-1" });
		// AND the new node's ownership has been recorded as the parent's owner.
		expect(setOwnership).toHaveBeenCalledWith("new-child-1", "/main.json");
	});

	it("moveNode: rejects cross-boundary move where one side lacks explicit ownership (CR-03 fail-open closed)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		// Setup: target node is owned by a $ref file, but the source node
		// (e.g. agent-created moments ago) has no entry in the map. Old code
		// would skip the gate; new code defaults source to cachedMainPath
		// and rejects with cross_ref_boundary because main.json !== ref.json.
		const ownership = new Map<string, string>([
			["dest-parent", "/refs/foo.json"],
		]);
		vi.mocked(getOwnership).mockReturnValue(ownership);
		vi.mocked(getCachedMainPath).mockReturnValue("/main.json");
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: {},
		}));
		await agentRequestHandler(
			ws,
			makeRequest("moveNode", {
				nodeId: "agent-created", // not in map
				newParentId: "dest-parent", // owned by /refs/foo.json
			}),
			mainWindow,
		);
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).not.toHaveBeenCalled();
		const env = JSON.parse(sent[0]);
		expect(env.error.code).toBe("cross_ref_boundary");
	});

	it("moveNode: allows in-main-file move when both sides default to cachedMainPath (CR-03 fail-closed false-positive guard)", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		// No explicit ownership entries; both sides fall back to cachedMainPath.
		// Without a valid fallback the gate would over-reject; verify it allows.
		const ownership = new Map<string, string>();
		vi.mocked(getOwnership).mockReturnValue(ownership);
		vi.mocked(getCachedMainPath).mockReturnValue("/main.json");
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async () => ({
			ok: true,
			data: { ok: true },
		}));
		await agentRequestHandler(
			ws,
			makeRequest("moveNode", {
				nodeId: "node-A",
				newParentId: "node-B",
			}),
			mainWindow,
		);
		// Forwarded to renderer (gate passed because both sides default to /main.json).
		expect(
			(
				mainWindow as {
					webview: { rpc: { request: { agentRequest: unknown } } };
				}
			).webview.rpc.request.agentRequest,
		).toHaveBeenCalledOnce();
		const env = JSON.parse(sent[0]);
		expect(env.error).toBeUndefined();
		expect(env.result).toEqual({ ok: true });
	});
});

// v0.7 CONC-01: GATE 2's Zod schemas strip unknown fields, so expectedRevision
// must be declared per write tool or the renderer's stale_write gate never
// sees it. This pins the passthrough.
describe("agentRequestHandler — expectedRevision passthrough (CONC-01)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("forwards expectedRevision through per-tool validation to the renderer", async () => {
		vi.mocked(loadSettings).mockReturnValue({});
		const { ws, sent } = makeWs();
		const mainWindow = makeMainWindow(async ({ tool, args }) => {
			expect(tool).toBe("updateNodeStatus");
			// The load-bearing assertion: Zod did NOT strip expectedRevision.
			expect(args).toEqual({
				nodeId: "00000000-0000-0000-0000-000000000001",
				status: "completed",
				expectedRevision: 3,
			});
			return { ok: true, data: { ok: true } };
		});
		await agentRequestHandler(
			ws,
			makeRequest("updateNodeStatus", {
				nodeId: "00000000-0000-0000-0000-000000000001",
				status: "completed",
				expectedRevision: 3,
			}),
			mainWindow,
		);
		const env = JSON.parse(sent[0]);
		expect(env.error).toBeUndefined();
		expect(env.result).toEqual({ ok: true });
	});
});

// v0.7 Phase 4 — GATE 2 shapes for caller-supplied createNode.id (UUID or
// slug ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$) and updateNodeNotes.mode enum.
describe("agentToolSchemas — createNode.id + updateNodeNotes.mode (v0.7 Phase 4)", () => {
	const base = { parentId: "p-1", title: "T" };

	it("accepts a UUID id and a slug id; both survive validation unstripped", () => {
		const uuid = validateToolInput("createNode", {
			...base,
			id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
		});
		expect(uuid.ok).toBe(true);
		expect((uuid as { ok: true; data: { id?: string } }).data.id).toBe(
			"7c9e6679-7425-40de-944b-e07fc1f90ae7",
		);
		const slug = validateToolInput("createNode", {
			...base,
			id: "phase-4.retry_1",
		});
		expect(slug.ok).toBe(true);
		expect((slug as { ok: true; data: { id?: string } }).data.id).toBe(
			"phase-4.retry_1",
		);
	});

	it("rejects malformed ids with invalid_input (spaces, bad leading char, >64 chars, empty)", () => {
		for (const id of ["has space", "-leading-dash", "a".repeat(65), ""]) {
			const r = validateToolInput("createNode", { ...base, id });
			expect(r.ok).toBe(false);
			expect((r as { ok: false; code: string }).code).toBe("invalid_input");
		}
	});

	it("accepts mode 'append' and 'replace' on updateNodeNotes; rejects other values", () => {
		const notesBase = { nodeId: "n-1", notes: "x" };
		expect(
			validateToolInput("updateNodeNotes", { ...notesBase, mode: "append" }).ok,
		).toBe(true);
		expect(
			validateToolInput("updateNodeNotes", { ...notesBase, mode: "replace" })
				.ok,
		).toBe(true);
		expect(validateToolInput("updateNodeNotes", notesBase).ok).toBe(true);
		const bad = validateToolInput("updateNodeNotes", {
			...notesBase,
			mode: "prepend",
		});
		expect(bad.ok).toBe(false);
		expect((bad as { ok: false; code: string }).code).toBe("invalid_input");
	});
});

describe("agentRequestHandler — revealNode raises the window", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("activates the main window after the renderer reveals the node", async () => {
		const { ws, sent } = makeWs();
		const win = makeMainWindow(async () => ({ ok: true, data: { ok: true } }));
		await agentRequestHandler(
			ws,
			makeRequest("revealNode", { nodeId: "n-1" }),
			win,
		);
		expect(activateMainWindow).toHaveBeenCalledWith(win);
		expect(JSON.parse(sent[0]).result).toEqual({ ok: true });
	});

	it("still answers ok when raising the window throws", async () => {
		vi.mocked(activateMainWindow).mockImplementationOnce(() => {
			throw new Error("no window");
		});
		const { ws, sent } = makeWs();
		const win = makeMainWindow(async () => ({ ok: true, data: { ok: true } }));
		await agentRequestHandler(
			ws,
			makeRequest("revealNode", { nodeId: "n-1" }),
			win,
		);
		const reply = JSON.parse(sent[0]);
		expect(reply.error).toBeUndefined();
		expect(reply.result).toEqual({ ok: true });
	});

	it("does not activate the window when the node is unknown", async () => {
		const { ws } = makeWs();
		const win = makeMainWindow(async () => ({
			ok: false,
			error: "Node 'x' not found.",
			code: "node_not_found",
		}));
		await agentRequestHandler(
			ws,
			makeRequest("revealNode", { nodeId: "x" }),
			win,
		);
		expect(activateMainWindow).not.toHaveBeenCalled();
	});

	it("does not activate the window for other tools", async () => {
		const { ws } = makeWs();
		const win = makeMainWindow(async () => ({ ok: true, data: {} }));
		await agentRequestHandler(ws, makeRequest("getOpenFile", {}), win);
		expect(activateMainWindow).not.toHaveBeenCalled();
	});

	it("requires a nodeId", () => {
		expect(validateToolInput("revealNode", {}).ok).toBe(false);
	});
});

describe("agentRequestHandler — a view of other tools' plan files", () => {
	let dir: string;
	let view: string;
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(loadSettings).mockReturnValue({});
		dir = mkdtempSync(join(tmpdir(), "rr-view-"));
		mkdirSync(join(dir, ".roadraven"));
		view = join(dir, ".roadraven", "plans.roadmap.json");
		writeFileSync(
			view,
			JSON.stringify({
				nodes: [
					{
						id: "root",
						metadata: { planView: true },
						children: [
							{ id: "n1", metadata: { source: "specs/001-a/tasks.md" } },
						],
					},
				],
			}),
		);
		vi.mocked(getCachedMainPath).mockReturnValue(view);
	});
	afterEach(() => {
		vi.mocked(getCachedMainPath).mockReturnValue(null);
		rmSync(dir, { recursive: true, force: true });
	});

	const ask = async (method: string, params: Record<string, unknown>) => {
		const { ws, sent } = makeWs();
		const forward = vi.fn(async () => ({ ok: true, data: {} }));
		await agentRequestHandler(
			ws,
			makeRequest(method, params),
			makeMainWindow(forward),
		);
		return { env: JSON.parse(sent[0]), forward };
	};

	it("refuses an edit and names the file to edit instead", async () => {
		for (const [method, params] of [
			["updateNodeStatus", { nodeId: "n1", status: "completed" }],
			["updateNodeNotes", { nodeId: "n1", notes: "x" }],
		] as const) {
			const { env, forward } = await ask(method, params);
			expect(env.error.code).toBe("plan_view_read_only");
			expect(env.error.message).toContain("specs/001-a/tasks.md");
			expect(forward).not.toHaveBeenCalled();
		}
	});

	it("gates a view written elsewhere with --out, by its mark", async () => {
		const elsewhere = join(dir, "board.roadmap.json");
		renameSync(view, elsewhere);
		vi.mocked(getCachedMainPath).mockReturnValue(elsewhere);
		const { env } = await ask("updateNodeStatus", {
			nodeId: "n1",
			status: "completed",
		});
		expect(env.error.code).toBe("plan_view_read_only");
	});

	it("leaves a person's own roadmap in .roadraven editable", async () => {
		const own = join(dir, ".roadraven", "own.roadmap.json");
		writeFileSync(own, JSON.stringify({ nodes: [{ id: "n1" }] }));
		vi.mocked(getCachedMainPath).mockReturnValue(own);
		const { forward } = await ask("updateNodeStatus", {
			nodeId: "n1",
			status: "completed",
		});
		expect(forward).toHaveBeenCalled();
	});

	it("still answers a read", async () => {
		const { forward } = await ask("getRoadmap", {});
		expect(forward).toHaveBeenCalled();
	});
});
