// v0.9.3 — the Bun gate takes the git link patch on createNode and updateNodes
// items and the branch / hasPr filters on findNodes; `auto` is sync's alone.
import { describe, expect, it } from "vitest";
import { validateToolInput } from "../../../src/bun/agentToolSchemas";

describe("git in the tool input schemas", () => {
	it("updateNodes takes an item that carries only git, null values included", () => {
		const params = {
			updates: [
				{ nodeId: "a", git: { branch: "feat/x", pr: 5, head: null } },
				{ nodeId: "b", git: null },
			],
		};
		expect(validateToolInput("updateNodes", params)).toEqual({
			ok: true,
			data: params,
		});
	});

	it("createNode keeps git", () => {
		const params = { parentId: "root", title: "N", git: { repo: "o/r" } };
		expect(validateToolInput("createNode", params)).toEqual({
			ok: true,
			data: params,
		});
	});

	it.each([
		["updateNodes", { updates: [{ nodeId: "a", git: { auto: {} } }] }],
		["createNode", { parentId: "root", title: "N", git: { auto: {} } }],
		["updateNodes", { updates: [{ nodeId: "a", git: { pr: "5" } }] }],
	])("%s refuses auto and a value of the wrong type", (method, params) => {
		expect(validateToolInput(method, params)).toMatchObject({
			ok: false,
			code: "invalid_input",
		});
	});

	it("findNodes keeps branch and hasPr", () => {
		const params = { branch: "feat/x", hasPr: true };
		expect(validateToolInput("findNodes", params)).toEqual({
			ok: true,
			data: params,
		});
	});
});
