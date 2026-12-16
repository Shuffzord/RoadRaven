// v0.9.3 — updateNodes: notesMode, the per-item result and failure details;
// getOpenFile: the app's version and tool list.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import desktopPkg from "../../../package.json" with { type: "json" };
import { handleAgentRequest } from "../../../src/mainview/rpc/agentRpcHandler";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";

const STAMP = "2026-01-01T00:00:00.000Z";

const makeSchema = () =>
	({
		version: "0.3",
		title: "Batch result",
		nodes: [
			{
				id: "root",
				title: "Root",
				status: "not-started",
				children: [
					{
						id: "a",
						title: "A",
						status: "not-started",
						notes: "old a",
						metadata: { stage: "plan", link: { pr: 1, tags: ["x", "y"] } },
						updatedAt: STAMP,
					},
					{ id: "b", title: "B", status: "in-progress", notes: "old b" },
					{ id: "c", title: "C", status: "not-started", updatedAt: STAMP },
				],
			},
		],
	}) as unknown as RoadmapSchema;

const node = (id: string) => useRoadmapStore.getState().nodeIndex.get(id);
const revision = () => useRoadmapStore.getState().agentRevision;

type BatchData = { updated: number; revision: number; results: unknown[] };
async function batch(updates: unknown[]): Promise<BatchData> {
	const result = await handleAgentRequest("updateNodes", { updates });
	if (!result.ok) throw new Error(result.error);
	return result.data as BatchData;
}

beforeEach(() => {
	useRoadmapStore.getState().loadSchema(makeSchema(), "/tmp/test.json"); // revision 1
});
afterEach(() => {
	useRoadmapStore.setState({
		schema: null,
		filePath: null,
		nodeIndex: new Map(),
		agentRevision: 0,
	});
	useEventLogStore.setState({ rows: [] });
});

describe("updateNodes notesMode", () => {
	it("append keeps each node's notes, puts the new line last, and advances the revision once", async () => {
		const data = await batch(
			["a", "b", "c"].map((nodeId) => ({
				nodeId,
				notes: `new ${nodeId}`,
				notesMode: "append",
			})),
		);
		expect(node("a")?.notes).toBe("old a\n\nnew a");
		expect(node("b")?.notes).toBe("old b\n\nnew b");
		expect(node("c")?.notes).toBe("new c"); // nothing to append to
		expect(data.revision).toBe(2);
		expect(revision()).toBe(2);
	});

	it.each([
		undefined,
		"replace",
	])("notesMode %s replaces the notes", async (notesMode) => {
		await batch([{ nodeId: "a", notes: "new", notesMode }]);
		expect(node("a")?.notes).toBe("new");
	});

	it("composes items on one node in order", async () => {
		await batch([
			{ nodeId: "a", notes: "one", notesMode: "append" },
			{ nodeId: "a", status: "in-progress" },
			{ nodeId: "a", notes: "two", notesMode: "append" },
			{ nodeId: "b", notes: "fresh" },
			{ nodeId: "b", notes: "more", notesMode: "append" },
		]);
		expect(node("a")?.notes).toBe("old a\n\none\n\ntwo");
		expect(node("b")?.notes).toBe("fresh\n\nmore");
		expect(revision()).toBe(2);
	});

	it("appends nothing when another item is invalid", async () => {
		const result = await handleAgentRequest("updateNodes", {
			updates: [
				{ nodeId: "a", notes: "line", notesMode: "append" },
				{ nodeId: "gone", status: "completed" },
			],
		});
		expect(result.ok).toBe(false);
		expect(node("a")?.notes).toBe("old a");
		expect(revision()).toBe(1);
	});
});

describe("updateNodes per-item result", () => {
	it("names the changed fields, or says unchanged", async () => {
		const data = await batch([
			{
				nodeId: "a",
				status: "in-progress",
				notes: "line",
				notesMode: "append",
				metadata: { stage: "build", owner: "x", link: null },
			},
			{ nodeId: "b", status: "in-progress", notes: "old b" },
			{ nodeId: "c", status: "completed", metadata: { none: null } },
		]);
		expect(data).toEqual({
			updated: 3,
			revision: 2,
			results: [
				{
					nodeId: "a",
					changed: [
						"status",
						"notes",
						"metadata.stage",
						"metadata.link",
						"metadata.owner",
					],
				},
				{ nodeId: "b", changed: "unchanged" },
				{ nodeId: "c", changed: ["status"] },
			],
		});
	});

	it("a patch that sets what is already there, nested values included, leaves node and revision alone", async () => {
		const before = structuredClone(node("a"));
		const data = await batch([
			{
				nodeId: "a",
				status: "not-started",
				metadata: { stage: "plan", link: { tags: ["x", "y"], pr: 1 } },
			},
		]);
		expect(data).toEqual({
			updated: 1,
			revision: 1,
			results: [{ nodeId: "a", changed: "unchanged" }],
		});
		expect(node("a")).toEqual(before);
	});

	it("sees a change inside a nested value", async () => {
		const data = await batch([
			{ nodeId: "a", metadata: { link: { pr: 1, tags: ["y", "x"] } } },
		]);
		expect(data.results).toEqual([{ nodeId: "a", changed: ["metadata.link"] }]);
		expect(data.revision).toBe(2);
	});

	it("compares a second item on one node with what the first left", async () => {
		const data = await batch([
			{ nodeId: "a", metadata: { owner: "x" } },
			{ nodeId: "a", metadata: { owner: "x" } },
		]);
		expect(data.results).toEqual([
			{ nodeId: "a", changed: ["metadata.owner"] },
			{ nodeId: "a", changed: "unchanged" },
		]);
	});
});

describe("updateNodes failures", () => {
	it("name the field and the offending value", async () => {
		const result = await handleAgentRequest("updateNodes", {
			updates: [
				{ nodeId: "gone", status: "completed" },
				{ nodeId: "a", status: "not-a-status" },
			],
		});
		expect(result).toMatchObject({ code: "batch_validation_failed" });
		expect((result as { data?: unknown }).data).toEqual({
			failures: [
				{
					index: 0,
					nodeId: "gone",
					code: "node_not_found",
					field: "nodeId",
					value: "gone",
				},
				{
					index: 1,
					nodeId: "a",
					code: "invalid_status",
					field: "status",
					value: "not-a-status",
				},
			],
		});
	});
});

describe("getOpenFile app facts", () => {
	const openFile = async () => {
		const result = await handleAgentRequest("getOpenFile", {});
		return (
			result as { data: { appVersion: string; supportedTools: string[] } }
		).data;
	};

	it("returns the app's version", async () => {
		expect((await openFile()).appVersion).toBe(desktopPkg.version);
	});

	it("lists exactly the tools the dispatcher has a case for", async () => {
		const source = readFileSync(
			join(import.meta.dirname, "../../../src/mainview/rpc/agentRpcHandler.ts"),
			"utf8",
		);
		const cases = [...source.matchAll(/^\t\tcase "(\w+)":/gm)].map((m) => m[1]);
		expect(cases).toContain("updateNodes");
		expect([...(await openFile()).supportedTools].sort()).toEqual(cases.sort());
	});
});
