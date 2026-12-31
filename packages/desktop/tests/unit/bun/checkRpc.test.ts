// The approval question and the socket's side of node checks
// (docs/node-proof.md, rules 2, 3 and 9).
import { describe, expect, it, vi } from "vitest";
import {
	type NodeCheck,
	NodeCheckSchema,
} from "../../../../../packages/core/src/check";

vi.mock("../../../src/bun/platform/dialogs", () => ({
	openFileDialog: vi.fn(async () => []),
}));
vi.mock("../../../src/bun/platform/window", () => ({
	activateMainWindow: vi.fn(),
}));

import { agentRequestHandler } from "../../../src/bun/agentRequestHandler";
import type { CheckEngine } from "../../../src/bun/checks/engine";
import { fileNames } from "../../../src/bun/checks/programs";
import { launchOf } from "../../../src/bun/checks/runCommand";
import { createCheckRpcHandlers } from "../../../src/bun/rpc/checkRpc";

const request = { filePath: "/p/plan.json", targets: [] };

function handlers(checks: NodeCheck[]) {
	const allow = vi.fn();
	const pending = async () => ({ project: "p", folder: "/p", checks });
	const engine = { pending, allow } as unknown as CheckEngine;
	return { rpc: createCheckRpcHandlers(engine), allow };
}

describe("the approval question", () => {
	it("shows the whole command, unusual text escaped, and the folder", async () => {
		const run = ["bun", "run", "te st", "ża"];
		const { rpc, allow } = handlers([{ run, cwd: "packages/a" }]);
		const [question] = await rpc.askApproval(request);
		expect(question).toMatchObject({
			commands: ['bun run "te st" "\\u017ca"   (in packages/a)'],
			folder: "/p",
		});
		expect(allow).not.toHaveBeenCalled();
		expect(await rpc.allowChecks({ id: question.id })).toEqual({ ok: true });
		expect(allow).toHaveBeenCalledWith("p", [{ run, cwd: "packages/a" }]);
	});

	it("allows only what was in the question that got the yes", async () => {
		const checks = Array.from({ length: 7 }, (_, i) => ({ run: [`c${i}`] }));
		const { rpc, allow } = handlers(checks);
		const questions = await rpc.askApproval(request);
		expect(questions.map((q) => q.commands.length)).toEqual([5, 2]);
		await rpc.allowChecks({ id: questions[0].id });
		expect(allow.mock.calls).toEqual([["p", checks.slice(0, 5)]]);
	});

	it("takes one yes per question, and none for a question not asked", async () => {
		const { rpc, allow } = handlers([{ run: ["a"] }]);
		const [{ id }] = await rpc.askApproval(request);
		await rpc.allowChecks({ id });
		expect(await rpc.allowChecks({ id })).toEqual({ ok: false });
		expect(await rpc.allowChecks({ id: "x" })).toEqual({ ok: false });
		expect(allow).toHaveBeenCalledOnce();
	});

	it("keeps every question of one request, however many", async () => {
		const checks = Array.from({ length: 115 }, (_, i) => ({ run: [`c${i}`] }));
		const { rpc } = handlers(checks);
		const answers = (await rpc.askApproval(request)).map(({ id }) =>
			rpc.allowChecks({ id }),
		);
		expect((await Promise.all(answers)).every((a) => a.ok)).toBe(true);
	});

	it("says that no command is allowed when git is only read", async () => {
		const { rpc } = handlers([{ landedOn: "main" }]);
		const [question] = await rpc.askApproval(request);
		expect(question.commands).toEqual([]);
		expect(question.note).toContain("No command");
	});

	it("asks nothing when nothing is pending", async () => {
		expect(await handlers([]).rpc.askApproval(request)).toEqual([]);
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
});

describe("a command on Windows", () => {
	const shim = () => "C:\\Program Files\\nodejs\\npm.cmd";

	it("is not handed to cmd.exe when that would read it differently", () => {
		expect(launchOf(["npm", "t & calc"], "win32", shim)).toContain("misread");
	});

	it("keeps its quotes when npm needs cmd.exe, which comes from Windows", () => {
		expect(launchOf(["npm", "run", "a b\\"], "win32", shim)).toEqual({
			bin: expect.stringMatching(/^[A-Z]:\\.*\\System32\\cmd\.exe$/i),
			args: [
				"/d",
				"/s",
				"/c",
				'""C:\\Program Files\\nodejs\\npm.cmd" "run" "a b\\\\""',
			],
			verbatim: true,
		});
	});

	it("is npm.cmd, not the script for other systems next to it", () => {
		const endings = [".exe", ".cmd"];
		expect(fileNames("npm", "win32", endings)).toEqual(["npm.exe", "npm.cmd"]);
		expect(fileNames("node.exe", "win32", endings)).toEqual(["node.exe"]);
		expect(fileNames("npm", "linux", endings)).toEqual(["npm"]);
	});

	it("does not start when it is not on the PATH: Windows would look in the project", () => {
		expect(launchOf(["gone"], "win32", () => null)).toContain("no program");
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
