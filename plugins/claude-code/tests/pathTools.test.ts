// openFile / saveFileAs send the path as this server's project sees it: a
// relative path is taken from the MCP server's own working directory, not
// from whichever project the RoadRaven it reaches was started in.
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { pathToolCallback } from "../src/tools/agentToolCallback";

function client() {
	return { request: vi.fn(async () => ({ filePath: "x" })) };
}

describe("pathToolCallback", () => {
	const cwd = resolve("/work/project-b");

	it("resolves a relative path against this server's working directory", async () => {
		const ws = client();
		await pathToolCallback(
			"saveFileAs",
			ws,
			() => cwd,
		)({ path: "plan-b.json" });
		expect(ws.request).toHaveBeenCalledWith("saveFileAs", {
			path: join(cwd, "plan-b.json"),
		});

		await pathToolCallback(
			"openFile",
			ws,
			() => cwd,
		)({
			path: "./docs/../roadmap.json",
		});
		expect(ws.request).toHaveBeenLastCalledWith("openFile", {
			path: join(cwd, "roadmap.json"),
		});
	});

	it("leaves an absolute path and the other arguments alone", async () => {
		const ws = client();
		const absolute = resolve("/elsewhere/roadmap.json");
		await pathToolCallback(
			"openFile",
			ws,
			() => cwd,
		)({
			path: absolute,
			expectedRevision: 3,
		});
		expect(ws.request).toHaveBeenCalledWith("openFile", {
			path: absolute,
			expectedRevision: 3,
		});
	});

	it("passes a missing or non-string path through for the app to refuse", async () => {
		const ws = client();
		await pathToolCallback("openFile", ws, () => cwd)({});
		expect(ws.request).toHaveBeenCalledWith("openFile", {});
	});
});
