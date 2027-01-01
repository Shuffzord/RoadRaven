// version_mismatch is raised here, in the plugin: an app too old for a tool
// cannot name its own version, and one too old for notesMode "append" would
// silently REPLACE the notes.
import { describe, expect, it, vi } from "vitest";
import {
	agentToolCallback,
	updateNodesCallback,
} from "../src/tools/agentToolCallback";
import { PACKAGE_VERSION } from "../src/version";

// An app that answers getOpenFile with `openFile` and any other tool with `reply`.
const app = (openFile: () => unknown, reply: () => unknown) => ({
	request: vi.fn(async (method: string, _params: Record<string, unknown>) =>
		method === "getOpenFile" ? openFile() : reply(),
	),
});
const fail = (code: string) => () => {
	throw Object.assign(new Error(`app says ${code}`), { code });
};
const oldApp = () => ({ filePath: null, nodeCount: 0 });
const newApp = () => ({ ...oldApp(), appVersion: "0.9.3" });
const methods = (client: ReturnType<typeof app>) =>
	client.request.mock.calls.map(([m]) => m);

describe("a tool the app does not know", () => {
	it.each([
		["updateNodes", "0.8.0"],
		["revealNode", "0.9.0"],
		["checkNode", "0.9.6"],
	])("%s names the minimum and both versions", async (tool, min) => {
		const call = async (openFile: () => unknown) =>
			(await agentToolCallback(tool, app(openFile, fail("unknown_tool")))({}))
				.content[0].text;
		expect(await call(oldApp)).toContain(
			`Error (version_mismatch): ${tool} needs app >= ${min}; app is older than 0.9.3, plugin is ${PACKAGE_VERSION}`,
		);
		expect(await call(() => ({ ...oldApp(), appVersion: "0.9.4" }))).toContain(
			`; app is 0.9.4, plugin is ${PACKAGE_VERSION}`,
		);
	});

	it("keeps unknown_tool when the minimum or the app's answer is missing", async () => {
		const noMinimum = app(oldApp, fail("unknown_tool"));
		const out = await agentToolCallback("getNode", noMinimum)({});
		expect(out.content[0].text).toMatch(/^Error \(unknown_tool\)/);
		expect(methods(noMinimum)).toEqual(["getNode"]);

		const noAnswer = app(fail("internal_error"), fail("unknown_tool"));
		const out2 = await agentToolCallback("revealNode", noAnswer)({});
		expect(out2.content[0].text).toMatch(/^Error \(unknown_tool\)/);
	});
});

describe('updateNodes with notesMode "append"', () => {
	const append = {
		updates: [
			{ nodeId: "a", status: "completed" },
			{ nodeId: "b", notes: "line", notesMode: "append" },
		],
		expectedRevision: 4,
	};

	it("sends nothing to an app that does not name its version", async () => {
		const client = app(oldApp, () => ({ updated: 2, revision: 5 }));
		const out = await updateNodesCallback(client)(append);
		expect(out.isError).toBe(true);
		expect(out.content[0].text).toContain(
			`Error (version_mismatch): updateNodes with notesMode "append" needs app >= 0.9.3; app is older than 0.9.3, plugin is ${PACKAGE_VERSION}`,
		);
		expect(methods(client)).toEqual(["getOpenFile"]);
	});

	it("sends nothing when the check itself fails", async () => {
		const client = app(fail("agent_api_disabled"), () => ({}));
		const out = await updateNodesCallback(client)(append);
		expect(out.content[0].text).toMatch(/^Error \(agent_api_disabled\)/);
		expect(methods(client)).toEqual(["getOpenFile"]);
	});

	it("goes by the presence of appVersion, not its number", async () => {
		const reply = { updated: 2, revision: 5 };
		const client = app(
			() => ({ ...newApp(), appVersion: "0.9.2" }),
			() => reply,
		);
		const out = await updateNodesCallback(client)(append);
		expect(out).toEqual({
			content: [{ type: "text", text: JSON.stringify(reply) }],
		});
		expect(client.request.mock.calls).toEqual([
			["getOpenFile", {}],
			["updateNodes", append],
		]);
	});

	it.each([
		undefined,
		"replace",
	])("makes no extra call for notesMode %s", async (notesMode) => {
		const client = app(oldApp, () => ({ updated: 1, revision: 5 }));
		const args = { updates: [{ nodeId: "a", notes: "n", notesMode }] };
		await updateNodesCallback(client)(args);
		expect(client.request.mock.calls).toEqual([["updateNodes", args]]);
	});
});
