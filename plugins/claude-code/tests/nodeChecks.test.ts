// Node checks in the plugin (docs/node-proof.md): which check shapes the input
// schemas take, and that an app without checks gets nothing sent.
import { describe, expect, it, vi } from "vitest";
import {
	createNodeCallback,
	updateNodesCallback,
} from "../src/tools/agentToolCallback";
import {
	CheckNodeInputSchema,
	CreateNodeInputSchema,
	UpdateNodesInputSchema,
} from "../src/tools/schemas";

const RUN = { run: ["bun", "run", "test"] };

const create = (check: unknown) =>
	CreateNodeInputSchema.safeParse({ parentId: "p", title: "T", check });
const update = (check: unknown) =>
	UpdateNodesInputSchema.safeParse({ updates: [{ nodeId: "a", check }] });

describe("input schemas", () => {
	it.each<[string, unknown]>([
		["a command", { ...RUN, cwd: "packages/core", timeoutSec: 60 }],
		["files", { files: { changed: ["src/**"], unchanged: ["tests/**"] } }],
		["a branch", { landedOn: "origin/main" }],
		["a pull request", { pr: "checks-passed" }],
		["a command of 1000 characters", { run: ["x".repeat(1000)] }],
	])("take %s", (_name, check) => {
		expect(create(check).data?.check).toEqual(check);
		expect(update(check).data?.updates[0].check).toEqual(check);
	});

	it.each<[string, unknown]>([
		["no condition", {}],
		["a folder without a command", { cwd: "src" }],
		["an unknown key", { ...RUN, shell: true }],
		["base, which the app writes", { ...RUN, base: "a".repeat(40) }],
		["null: an agent cannot remove a check", null],
		["a command line instead of argv", { run: "bun run test" }],
		["an empty argv", { run: [] }],
		["a control character", { run: ["echo", "a\u001b[2Kb"] }],
		["a line break", { run: ["echo", "a\nb"] }],
		["a bidirectional character", { run: ["echo", "a\u202eb"] }],
		["an invisible character", { run: ["echo", "a\u200bb"] }],
		["an argument over 1000 characters", { run: ["x".repeat(1001)] }],
		["1001 characters in all", { run: ["x".repeat(500), "y".repeat(500)] }],
		["a cwd that leads out", { ...RUN, cwd: "a/../../b" }],
		["a cwd that leads out, Windows", { ...RUN, cwd: "a\\..\\..\\b" }],
		["an absolute cwd", { ...RUN, cwd: "/etc" }],
		["an absolute cwd, Windows", { ...RUN, cwd: "C:\\x" }],
		["files without a pattern", { files: {} }],
		["a branch that reads as an option", { landedOn: "--output=x" }],
		["another pull request state", { pr: "open" }],
	])("refuse %s", (_name, check) => {
		expect(create(check).success).toBe(false);
		expect(update(check).success).toBe(false);
	});

	it("refuse a correction written into the check itself", () => {
		const corrections = [{ commit: "c".repeat(40), files: [], reason: "x" }];
		expect(update({ ...RUN, corrections }).success).toBe(false);
	});

	it("checkNode takes a node, again and a correction", () => {
		const input = { nodeId: "a", again: true, correction: "It read 5 as 6." };
		expect(
			CheckNodeInputSchema.safeParse({ nodeId: "a", correction: "" }).success,
		).toBe(false);
		expect(CheckNodeInputSchema.parse(input)).toEqual(input);
		expect(CheckNodeInputSchema.safeParse({ again: true }).success).toBe(false);
	});
});

const app = (supportedTools?: string[]) => ({
	request: vi.fn(async (method: string, _params: Record<string, unknown>) =>
		method === "getOpenFile"
			? { appVersion: "0.9.4", supportedTools }
			: { ok: true },
	),
});

const CALLS = [
	{
		tool: "createNode",
		callback: createNodeCallback,
		withCheck: { parentId: "p", title: "T", check: RUN },
		without: { parentId: "p", title: "T" },
	},
	{
		tool: "updateNodes",
		callback: updateNodesCallback,
		withCheck: {
			updates: [
				{ nodeId: "a", status: "active" },
				{ nodeId: "b", check: RUN },
			],
		},
		without: { updates: [{ nodeId: "a", status: "active" }] },
	},
];

describe.each(CALLS)("$tool", ({ tool, callback, withCheck, without }) => {
	it.each([
		["does not list checkNode", ["getRoadmap", tool]],
		["lists no tools", undefined],
	])("sends no check to an app that %s", async (_name, tools) => {
		const client = app(tools);
		const out = await callback(client)(withCheck);
		expect(out.isError).toBe(true);
		expect(out.content[0].text).toMatch(/^Error \(version_mismatch\): /);
		expect(client.request.mock.calls).toEqual([["getOpenFile", {}]]);
	});

	it("sends the check as given to an app that knows checks", async () => {
		const client = app([tool, "checkNode"]);
		const out = await callback(client)(withCheck);
		expect(out.isError).toBeUndefined();
		expect(client.request.mock.calls).toEqual([
			["getOpenFile", {}],
			[tool, withCheck],
		]);
	});

	it("sends a call without a check to any app, with no extra request", async () => {
		const client = app();
		await callback(client)(without);
		expect(client.request.mock.calls).toEqual([[tool, without]]);
	});
});
