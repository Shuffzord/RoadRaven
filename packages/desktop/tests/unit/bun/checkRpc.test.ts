// The native approval window and the socket's side of node checks
// (docs/node-proof.md, rules 2, 3 and 9).
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	type NodeCheck,
	NodeCheckSchema,
} from "../../../../../packages/core/src/check";

vi.mock("../../../src/bun/platform/dialogs", () => ({
	confirmDialog: vi.fn(async () => true),
	openFileDialog: vi.fn(async () => []),
}));
vi.mock("../../../src/bun/platform/window", () => ({
	activateMainWindow: vi.fn(),
}));

import { agentRequestHandler } from "../../../src/bun/agentRequestHandler";
import type { CheckEngine } from "../../../src/bun/checks/engine";
import { platformArgv } from "../../../src/bun/checks/runCommand";
import { confirmDialog } from "../../../src/bun/platform/dialogs";
import { createCheckRpcHandlers } from "../../../src/bun/rpc/checkRpc";

const ask = vi.mocked(confirmDialog);
const request = { filePath: "/p/plan.json", targets: [] };

function handlers(checks: NodeCheck[]) {
	const allow = vi.fn();
	const pending = async () => ({ project: "p", folder: "/p", checks });
	const engine = { pending, allow } as unknown as CheckEngine;
	return { rpc: createCheckRpcHandlers(engine), allow };
}

beforeEach(() => ask.mockReset().mockResolvedValue(true));

describe("the approval window", () => {
	it("shows the whole command, unusual text escaped, and the folder", async () => {
		const run = ["bun", "run", "te st", "ża"];
		const { rpc, allow } = handlers([{ run, cwd: "packages/a" }]);
		expect(await rpc.approveChecks(request)).toEqual({ approved: true });
		expect(ask.mock.calls[0][0].detail).toMatch(
			/^bun run "te st" "\\u017ca" {3}\(in packages\/a\)\n\nProject: \/p\n/,
		);
		expect(allow).toHaveBeenCalledWith("p", [{ run, cwd: "packages/a" }]);
	});

	it("allows only what was shown and agreed to", async () => {
		const checks = Array.from({ length: 7 }, (_, i) => ({ run: [`c${i}`] }));
		const { rpc, allow } = handlers(checks);
		ask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
		expect(await rpc.approveChecks(request)).toEqual({ approved: false });
		expect(ask.mock.calls[0][0].detail).not.toContain("c5");
		expect(allow.mock.calls).toEqual([["p", checks.slice(0, 5)]]);
	});

	it("is open once at a time", async () => {
		const { rpc } = handlers([{ run: ["a"] }]);
		const answers = await Promise.all([
			rpc.approveChecks(request),
			rpc.approveChecks(request),
		]);
		expect(answers.map((a) => a.approved)).toEqual([true, false]);
		expect(ask).toHaveBeenCalledTimes(1);
	});
});

describe("a check that would not be what it looks like", () => {
	it.each([
		["a line break", { run: ["bun", "test\nrm"] }],
		["a direction override", { run: ["bun", "\u202etest"] }],
		["an invisible character", { run: ["bun", "te\u200bst"] }],
		["more text than a person reads", { run: ["a", "b".repeat(1000)] }],
		["a folder outside", { run: ["a"], cwd: "../x" }],
		["an absolute folder", { run: ["a"], cwd: "/x" }],
		["a Windows folder", { run: ["a"], cwd: "C:\\x" }],
		["an option for a branch", { landedOn: "--upload-pack=x" }],
		["a pattern git does not expand", { files: { unchanged: ["a/{b,c}/**"] } }],
		["a pattern that means not", { files: { unchanged: ["!src/**"] } }],
		["no condition", { cwd: "a" }],
		["an unknown condition", { run: ["a"], shell: true }],
	])("is refused: %s", (_, check) => {
		expect(NodeCheckSchema.safeParse(check).success).toBe(false);
	});

	it("is not handed to cmd.exe, which would read it differently", () => {
		const shim = () => "C:\\npm.cmd";
		expect(platformArgv(["npm", "t & calc"], "win32", shim)).toBeNull();
		expect(platformArgv(["npm", "test"], "win32", shim)).toEqual([
			"cmd.exe",
			"/d",
			"/c",
			"C:\\npm.cmd",
			"test",
		]);
	});
});

describe("a web page on the socket", () => {
	const send = async (method: string, params: object, origin?: string) => {
		const sent: string[] = [];
		const ws = { data: { origin }, send: (s: string) => sent.push(s) };
		const answer = vi.fn(async () => ({ ok: true, data: {} }));
		const window = { webview: { rpc: { request: { agentRequest: answer } } } };
		const frame = { type: "request" as const, id: "1", method, params };
		await agentRequestHandler(ws as never, frame as never, window as never);
		return JSON.parse(sent[0]).error?.code;
	};

	it("cannot run or write a check; a local client can", async () => {
		const check = { run: ["a"] };
		const writes: [string, object][] = [
			["checkNode", { nodeId: "a" }],
			["createNode", { parentId: "a", title: "b", check }],
			["updateNodes", { updates: [{ nodeId: "a", check }] }],
		];
		for (const [method, params] of writes) {
			expect(await send(method, params, "https://evil.example")).toBe(
				"agent_api_disabled",
			);
			expect(await send(method, params)).toBeUndefined();
		}
	});
});
