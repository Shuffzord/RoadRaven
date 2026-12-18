// v0.9.3 — the git link in the plugin: the input schemas take the patch and
// the findNodes filters, and an app too old to know them gets nothing sent.
import { describe, expect, it, vi } from "vitest";
import {
	createNodeCallback,
	findNodesCallback,
	updateNodesCallback,
} from "../src/tools/agentToolCallback";
import {
	CreateNodeInputSchema,
	FindNodesInputSchema,
	UpdateNodesInputSchema,
} from "../src/tools/schemas";
import { PACKAGE_VERSION } from "../src/version";

const app = (
	appVersion: string | undefined,
	reply: unknown = { ok: true },
) => ({
	request: vi.fn(async (method: string, _params: Record<string, unknown>) =>
		method === "getOpenFile" ? { filePath: null, appVersion } : reply,
	),
});
const methods = (client: ReturnType<typeof app>) =>
	client.request.mock.calls.map(([m]) => m);

describe("input schemas", () => {
	it("take a git patch on createNode and on an updateNodes item", () => {
		const git = { repo: "o/r", branch: "feat/x", pr: 5, head: null };
		expect(
			CreateNodeInputSchema.parse({ parentId: "p", title: "T", git }).git,
		).toEqual(git);
		const item = UpdateNodesInputSchema.parse({
			updates: [
				{ nodeId: "a", git },
				{ nodeId: "b", git: null },
			],
		}).updates;
		expect(item).toEqual([
			{ nodeId: "a", git },
			{ nodeId: "b", git: null },
		]);
	});

	it("refuse auto, which GitHub sync writes", () => {
		expect(
			UpdateNodesInputSchema.safeParse({
				updates: [{ nodeId: "a", git: { auto: { at: "x" } } }],
			}).success,
		).toBe(false);
	});

	it("findNodes takes branch and hasPr", () => {
		expect(
			FindNodesInputSchema.parse({ branch: "feat/x", hasPr: false }),
		).toEqual({ branch: "feat/x", hasPr: false });
	});
});

describe("an app older than 0.9.3", () => {
	const mismatch = (what: string) =>
		`Error (version_mismatch): ${what} needs app >= 0.9.3; app is older than 0.9.3, plugin is ${PACKAGE_VERSION}`;

	it("gets no createNode with git", async () => {
		const client = app(undefined);
		const out = await createNodeCallback(client)({
			parentId: "p",
			title: "T",
			git: { branch: "x" },
		});
		expect(out.content[0].text).toContain(mismatch("createNode with git"));
		expect(methods(client)).toEqual(["getOpenFile"]);
	});

	it("gets no updateNodes batch with git", async () => {
		const client = app(undefined);
		const out = await updateNodesCallback(client)({
			updates: [
				{ nodeId: "a", status: "completed" },
				{ nodeId: "b", git: null },
			],
		});
		expect(out.content[0].text).toContain(mismatch("updateNodes with git"));
		expect(methods(client)).toEqual(["getOpenFile"]);
	});

	it.each([
		{ branch: "x" },
		{ hasPr: true },
	])("gets no findNodes filtered by %o", async (filter) => {
		const client = app(undefined);
		const out = await findNodesCallback(client)(filter);
		expect(out.content[0].text).toContain(
			mismatch(`findNodes with ${Object.keys(filter)[0]}`),
		);
		expect(methods(client)).toEqual(["getOpenFile"]);
	});

	it("still gets calls without them, with no extra request", async () => {
		const client = app(undefined, { nodeId: "n" });
		await createNodeCallback(client)({ parentId: "p", title: "T" });
		await findNodesCallback(client)({ status: "completed" });
		expect(methods(client)).toEqual(["createNode", "findNodes"]);
	});
});

describe("an app that names its version", () => {
	it("gets git and the filters as sent", async () => {
		const client = app("0.9.3", { nodes: [] });
		await createNodeCallback(client)({
			parentId: "p",
			title: "T",
			git: { pr: 1 },
		});
		await findNodesCallback(client)({ branch: "x", hasPr: true });
		expect(client.request.mock.calls).toEqual([
			["getOpenFile", {}],
			["createNode", { parentId: "p", title: "T", git: { pr: 1 } }],
			["getOpenFile", {}],
			["findNodes", { branch: "x", hasPr: true }],
		]);
	});
});
