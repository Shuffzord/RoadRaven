// v0.9.3 — the git link through the agent tools: a patch on createNode and on
// updateNodes items, landing on readGitLink and dropping the legacy metadata
// keys; findNodes by branch / hasPr; getNode and findNodes answer the link as
// readGitLink gives it; the store's updateNodeGit action.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import { canonicalizeSchemaJson } from "../../../src/bun/canonicalJson";
import { handleAgentRequest } from "../../../src/mainview/rpc/agentRpcHandler";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";

const STAMP = "2026-01-01T00:00:00.000Z";

const makeSchema = () =>
	({
		version: "0.3",
		title: "Git link",
		nodes: [
			{
				id: "root",
				title: "Root",
				status: "not-started",
				children: [
					{
						id: "legacy",
						title: "Legacy",
						status: "in-progress",
						metadata: {
							branch: "feat/x",
							pr: "209",
							pr_url: "https://github.com/o/r/pull/209",
							stage: "build",
						},
						updatedAt: STAMP,
					},
					{
						id: "linked",
						title: "Linked",
						status: "in-progress",
						git: { branch: "feat/y" },
						updatedAt: STAMP,
					},
					{ id: "plain", title: "Plain", status: "not-started" },
				],
			},
		],
	}) as unknown as RoadmapSchema;

const node = (id: string) => useRoadmapStore.getState().nodeIndex.get(id);
const revision = () => useRoadmapStore.getState().agentRevision;
const hasGit = (id: string) => Object.hasOwn(node(id) ?? {}, "git");
const saved = () => canonicalizeSchemaJson(useRoadmapStore.getState().schema);

async function batch(updates: unknown[]) {
	const result = await handleAgentRequest("updateNodes", { updates });
	if (!result.ok) throw new Error(result.error);
	return result.data as { revision: number; results: unknown[] };
}

beforeEach(() => {
	useRoadmapStore.getState().loadSchema(makeSchema(), "/tmp/test.json");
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

describe("updateNodes git", () => {
	it("lands on the legacy link, drops the legacy keys and names every change", async () => {
		const data = await batch([{ nodeId: "legacy", git: { head: "abc1234" } }]);
		expect(node("legacy")?.git).toEqual({
			repo: "o/r",
			branch: "feat/x",
			pr: 209,
			head: "abc1234",
		});
		expect(node("legacy")?.metadata).toEqual({ stage: "build" });
		expect(node("legacy")?.updatedAt).not.toBe(STAMP);
		expect(data).toMatchObject({ revision: 2 });
		expect(data.results).toEqual([
			{
				nodeId: "legacy",
				changed: [
					"git.repo",
					"git.branch",
					"git.pr",
					"git.head",
					"metadata.branch",
					"metadata.pr",
					"metadata.pr_url",
				],
			},
		]);
		expect(revision()).toBe(2);
	});

	it("a null value deletes that key; an empty link removes the git key", async () => {
		const data = await batch([
			{ nodeId: "linked", git: { pr: 5 } },
			{ nodeId: "linked", git: { branch: null } },
		]);
		expect(node("linked")?.git).toEqual({ pr: 5 });
		expect(data.results).toEqual([
			{ nodeId: "linked", changed: ["git.pr"] },
			{ nodeId: "linked", changed: ["git.branch"] },
		]);
		await batch([{ nodeId: "linked", git: { pr: null } }]);
		expect(hasGit("linked")).toBe(false);
	});

	it("git: null removes the link, legacy keys included", async () => {
		const data = await batch([
			{ nodeId: "legacy", git: null },
			{ nodeId: "linked", git: null },
		]);
		expect(readGitLink(node("legacy") ?? {})).toBeUndefined();
		expect(node("legacy")?.metadata).toEqual({ stage: "build" });
		expect(hasGit("linked")).toBe(false);
		expect(data.results).toEqual([
			{
				nodeId: "legacy",
				changed: ["metadata.branch", "metadata.pr", "metadata.pr_url"],
			},
			{ nodeId: "linked", changed: ["git.branch"] },
		]);
		expect(revision()).toBe(2);
	});

	it("the same patch twice: the second is unchanged and keeps the revision", async () => {
		const patch = [{ nodeId: "legacy", git: { branch: "feat/z", pr: 7 } }];
		await batch(patch);
		const before = structuredClone(node("legacy"));
		const data = await batch(patch);
		expect(data).toEqual({
			updated: 1,
			revision: 2,
			results: [{ nodeId: "legacy", changed: "unchanged" }],
		});
		expect(node("legacy")).toEqual(before);
	});

	it("git lands after the item's metadata patch", async () => {
		await batch([
			{ nodeId: "plain", metadata: { branch: "feat/p", k: 1 }, git: { pr: 3 } },
		]);
		expect(node("plain")?.git).toEqual({ branch: "feat/p", pr: 3 });
		expect(node("plain")?.metadata).toEqual({ k: 1 });
	});

	it.each([
		["pr", -3],
		["pr", "209"],
		["head", "not-a-sha"],
		["repo", "no-slash"],
		["branch", "has space"],
	])("an invalid %s rejects the whole batch with field and value", async (key, value) => {
		const before = saved();
		const result = await handleAgentRequest("updateNodes", {
			updates: [
				{ nodeId: "plain", status: "completed" },
				{ nodeId: "legacy", git: { [key]: value } },
			],
		});
		expect(result).toMatchObject({
			ok: false,
			code: "batch_validation_failed",
			data: {
				failures: [
					{
						index: 1,
						nodeId: "legacy",
						code: "invalid_git",
						field: `git.${key}`,
						value,
					},
				],
			},
		});
		expect(saved()).toBe(before);
		expect(revision()).toBe(1);
	});
});

describe("createNode git", () => {
	it("creates the node with the link and without the legacy keys", async () => {
		const result = await handleAgentRequest("createNode", {
			parentId: "root",
			title: "New",
			metadata: { branch: "old", k: 1 },
			git: { branch: "feat/n", pr: 7 },
		});
		expect(result.ok).toBe(true);
		const id = (result as { data: { nodeId: string } }).data.nodeId;
		expect(node(id)?.git).toEqual({ branch: "feat/n", pr: 7 });
		expect(node(id)?.metadata).toEqual({ k: 1 });
	});

	it("an invalid value creates nothing and names field and value", async () => {
		const before = saved();
		const result = await handleAgentRequest("createNode", {
			parentId: "root",
			title: "New",
			git: { pr: 0 },
		});
		expect(result).toMatchObject({
			ok: false,
			code: "invalid_git",
			data: { field: "git.pr", value: 0 },
		});
		expect(saved()).toBe(before);
	});

	it("without git creates no git key", async () => {
		const result = await handleAgentRequest("createNode", {
			parentId: "root",
			title: "New",
			metadata: { branch: "kept" },
		});
		const id = (result as { data: { nodeId: string } }).data.nodeId;
		expect(hasGit(id)).toBe(false);
		expect(node(id)?.metadata).toEqual({ branch: "kept" });
	});
});

describe("store action updateNodeGit", () => {
	it("writes through the same logic and bumps the revision once", () => {
		const out = useRoadmapStore.getState().updateNodeGit("legacy", { pr: 210 });
		expect(out).toEqual({
			ok: true,
			changed: [
				"git.repo",
				"git.branch",
				"git.pr",
				"metadata.branch",
				"metadata.pr",
				"metadata.pr_url",
			],
		});
		expect(node("legacy")?.git).toEqual({
			repo: "o/r",
			branch: "feat/x",
			pr: 210,
		});
		expect(revision()).toBe(2);
	});

	it("refuses an invalid value and writes nothing", () => {
		const before = saved();
		const out = useRoadmapStore
			.getState()
			.updateNodeGit("linked", { head: "zz" });
		expect(out).toEqual({ ok: false, field: "git.head", value: "zz" });
		expect(saved()).toBe(before);
	});
});

describe("reading the link", () => {
	it("findNodes filters on branch and hasPr through readGitLink", async () => {
		const ids = async (filter: Record<string, unknown>) => {
			const result = await handleAgentRequest("findNodes", filter);
			const data = (result as { data: { nodes: { node: RoadmapNode }[] } })
				.data;
			return data.nodes.map((m) => m.node.id);
		};
		expect(await ids({ branch: "feat/x" })).toEqual(["legacy"]);
		expect(await ids({ branch: "feat/y" })).toEqual(["linked"]);
		expect(await ids({ hasPr: true })).toEqual(["legacy"]);
		expect(await ids({ hasPr: false })).toEqual(["root", "linked", "plain"]);
		expect(await ids({ branch: "feat/y", hasPr: false })).toEqual(["linked"]);
	});

	it("getNode and findNodes answer git as readGitLink gives it; getRoadmap and the store are untouched", async () => {
		const before = saved();
		const got = await handleAgentRequest("getNode", { nodeId: "legacy" });
		const link = { repo: "o/r", branch: "feat/x", pr: 209 };
		expect((got as { data: { node: RoadmapNode } }).data.node.git).toEqual(
			link,
		);
		const found = await handleAgentRequest("findNodes", { branch: "feat/x" });
		expect(
			(found as { data: { nodes: { node: RoadmapNode }[] } }).data.nodes[0].node
				.git,
		).toEqual(link);
		const tree = await handleAgentRequest("getRoadmap", {});
		const schema = (tree as { data: { schema: RoadmapSchema } }).data.schema;
		expect("git" in (schema.nodes[0].children?.[0] ?? {})).toBe(false);
		expect(saved()).toBe(before);
	});
});

describe("save and load", () => {
	it("a node written this way passes RoadmapSchemaSchema and keeps its link", async () => {
		await batch([
			{ nodeId: "legacy", git: { head: "abc1234" } },
			{ nodeId: "plain", git: { repo: "o/other", pr: 1 } },
		]);
		const reloaded = RoadmapSchemaSchema.parse(JSON.parse(saved()));
		const legacy = reloaded.nodes[0].children?.[0];
		expect(legacy?.git).toEqual({
			repo: "o/r",
			branch: "feat/x",
			pr: 209,
			head: "abc1234",
		});
		expect(saved()).toContain(
			'"git": {\n            "repo": "o/r",\n            "branch": "feat/x"',
		);
	});

	it("a roadmap never given git saves byte for byte as before", async () => {
		const schemaOnly = makeSchema();
		const original = canonicalizeSchemaJson({
			...schemaOnly,
			revision: useRoadmapStore.getState().schema?.revision,
		});
		await handleAgentRequest("getNode", { nodeId: "legacy" });
		await handleAgentRequest("findNodes", { hasPr: true });
		expect(saved()).toBe(original);
	});
});

describe("updateNodes git — metadata it leaves alone", () => {
	it("keeps legacy-named keys on a node that already has git", async () => {
		await batch([
			{
				nodeId: "linked",
				metadata: { branch: "release-train", head: "Alice" },
			},
		]);
		const data = await batch([{ nodeId: "linked", git: { head: "abcdef1" } }]);
		expect(node("linked")?.metadata).toEqual({
			branch: "release-train",
			head: "Alice",
		});
		expect(data.results).toEqual([{ nodeId: "linked", changed: ["git.head"] }]);
	});

	it("keeps legacy keys whose values could not be read", async () => {
		const metadata = {
			pr: "PR-12",
			branch: "my feature branch",
			pr_url: "https://gitlab.example/x/y/-/merge_requests/3",
		};
		await batch([{ nodeId: "plain", metadata }]);
		const data = await batch([{ nodeId: "plain", git: { pr: 12 } }]);
		expect(node("plain")?.git).toEqual({ pr: 12 });
		expect(node("plain")?.metadata).toEqual(metadata);
		expect(data.results).toEqual([{ nodeId: "plain", changed: ["git.pr"] }]);
	});
});
