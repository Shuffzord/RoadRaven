// st-mcp: status inputs of the agent tools follow the open roadmap's
// statusConfig (any declared id, or a category name as an alias); reads report
// categories; createRoadmap checks a new statusConfig with NewStatusConfigSchema.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	NEW_STATUS_CONFIG_HINT,
	type RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import {
	isDeclaredStatus,
	NEW_ROADMAP_STATUS_CONFIG,
} from "../../../../../packages/core/src/statusCategory";
import { handleAgentRequest } from "../../../src/mainview/rpc/agentRpcHandler";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";

vi.mock("../../../src/mainview/rpc", () => ({
	electroview: { rpc: { request: { newFile: vi.fn() } } },
}));

const A = "a";
const B = "b";

// A roadmap with its own statuses; "done" is a declared id spelled like a
// category, and its category is open, so it must win over the alias.
function customRoadmap(): RoadmapSchema {
	return {
		version: "1.0",
		title: "Custom",
		statusConfig: [
			{ id: "todo", label: "To do", category: "open" },
			{ id: "building", label: "Building", category: "active" },
			{ id: "review", label: "Review", category: "active" },
			{ id: "parked", label: "Parked", category: "waiting" },
			{ id: "shipped", label: "Shipped", category: "done" },
		],
		nodes: [
			{
				id: A,
				title: "A",
				status: "todo",
				children: [{ id: B, title: "B", status: "review" }],
			},
		],
	};
}

function load(schema: RoadmapSchema) {
	useRoadmapStore.getState().loadSchema(schema, "/tmp/statuses.json");
}

const statusOf = (id: string) =>
	useRoadmapStore.getState().nodeIndex.get(id)?.status;

beforeEach(() => {
	load(customRoadmap());
	useEventLogStore.setState({ rows: [] });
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

describe("status inputs accept the roadmap's ids", () => {
	it("updateNodeStatus sets a declared custom id", async () => {
		const r = await handleAgentRequest("updateNodeStatus", {
			nodeId: A,
			status: "building",
		});
		expect(r.ok).toBe(true);
		expect(statusOf(A)).toBe("building");
	});

	it("updateNodes sets a declared custom id", async () => {
		const r = await handleAgentRequest("updateNodes", {
			updates: [{ nodeId: A, status: "parked" }],
		});
		expect(r.ok).toBe(true);
		expect(statusOf(A)).toBe("parked");
	});

	it("createNode takes a declared custom id", async () => {
		const r = await handleAgentRequest("createNode", {
			parentId: A,
			title: "C",
			status: "review",
		});
		expect(r.ok).toBe(true);
		const { nodeId } = (r as { ok: true; data: { nodeId: string } }).data;
		expect(statusOf(nodeId)).toBe("review");
	});

	it("refuses an undeclared id with invalid_status listing the valid ids", async () => {
		const single = await handleAgentRequest("updateNodeStatus", {
			nodeId: A,
			status: "in-progress",
		});
		expect(single).toMatchObject({ ok: false, code: "invalid_status" });
		const hint = (single as { hint?: string }).hint ?? "";
		for (const id of ["todo", "building", "review", "parked", "shipped"])
			expect(hint).toContain(id);

		const created = await handleAgentRequest("createNode", {
			parentId: A,
			title: "C",
			status: "in-progress",
		});
		expect(created).toMatchObject({ ok: false, code: "invalid_status" });
		expect((created as { hint?: string }).hint).toContain("shipped");

		const batch = await handleAgentRequest("updateNodes", {
			updates: [{ nodeId: A, status: "in-progress" }],
		});
		expect(batch).toMatchObject({
			ok: false,
			code: "batch_validation_failed",
			data: { failures: [{ index: 0, code: "invalid_status" }] },
		});
		expect((batch as { hint?: string }).hint).toContain("shipped");
		expect(statusOf(A)).toBe("todo");
	});

	it("a file without statusConfig accepts the four and refuses others", async () => {
		const legacy = customRoadmap();
		delete legacy.statusConfig;
		legacy.nodes[0].status = "not-started";
		legacy.nodes[0].children = [];
		load(legacy);
		for (const status of [
			"in-progress",
			"blocked",
			"completed",
			"not-started",
		]) {
			const r = await handleAgentRequest("updateNodeStatus", {
				nodeId: A,
				status,
			});
			expect(r.ok).toBe(true);
			expect(statusOf(A)).toBe(status);
		}
		const r = await handleAgentRequest("updateNodeStatus", {
			nodeId: A,
			status: "review",
		});
		expect(r).toMatchObject({ ok: false, code: "invalid_status" });
	});
});

describe("a category name is an alias for the roadmap's default status of it", () => {
	it("resolves each category on every status input", async () => {
		await handleAgentRequest("updateNodeStatus", {
			nodeId: A,
			status: "active",
		});
		expect(statusOf(A)).toBe("building");
		await handleAgentRequest("updateNodes", {
			updates: [{ nodeId: B, status: "done" }],
		});
		expect(statusOf(B)).toBe("shipped");
		const r = await handleAgentRequest("createNode", {
			parentId: A,
			title: "C",
			status: "waiting",
		});
		const { nodeId } = (r as { ok: true; data: { nodeId: string } }).data;
		expect(statusOf(nodeId)).toBe("parked");
	});

	it("a declared id wins over a category name of the same spelling", async () => {
		const schema = customRoadmap();
		schema.statusConfig?.push({
			id: "done",
			label: "Done-ish",
			category: "open",
		});
		load(schema);
		await handleAgentRequest("updateNodeStatus", { nodeId: A, status: "done" });
		expect(statusOf(A)).toBe("done");
	});
});

describe("an unknown-status hint offers only category names that work", () => {
	const withStatuses = (statusConfig: RoadmapSchema["statusConfig"]) => {
		const schema = customRoadmap();
		schema.statusConfig = statusConfig;
		schema.nodes[0].status = statusConfig?.[0]?.id ?? "not-started";
		schema.nodes[0].children = [];
		load(schema);
	};
	const hintFor = async (status: string) =>
		(
			(await handleAgentRequest("updateNodeStatus", { nodeId: A, status })) as {
				hint?: string;
			}
		).hint ?? "";

	it("lists a category only when the roadmap has a declared status for it", async () => {
		withStatuses([
			{ id: "todo", label: "To do", category: "open" },
			{ id: "fin", label: "Fin", category: "done" },
		]);
		expect(await hintFor("nope")).toBe(
			"Use one of: todo, fin, or a category name: open, done.",
		);
	});

	it("leaves the category part out when no category works", async () => {
		withStatuses([
			{ id: "open", label: "Open", category: "open" },
			{ id: "done", label: "Done", category: "done" },
		]);
		expect(await hintFor("nope")).toBe("Use one of: open, done.");
	});
});

describe("reads speak in categories", () => {
	it("getStatusConfig returns the category of each entry", async () => {
		const legacy = customRoadmap();
		legacy.statusConfig = [
			{ id: "not-started", label: "Not Started" },
			{ id: "blocked", label: "Blocked" },
			{ id: "later", label: "Later" },
		];
		legacy.nodes[0].status = "not-started";
		legacy.nodes[0].children = [];
		load(legacy);
		const r = await handleAgentRequest("getStatusConfig", {});
		expect(r).toEqual({
			ok: true,
			data: {
				statusConfig: [
					{ id: "not-started", label: "Not Started", category: "open" },
					{ id: "blocked", label: "Blocked", category: "waiting" },
					{ id: "later", label: "Later", category: "open" },
				],
			},
		});
	});

	it("findNodes filters by category", async () => {
		const r = await handleAgentRequest("findNodes", { category: "active" });
		const nodes = (
			r as { ok: true; data: { nodes: { node: { id: string } }[] } }
		).data.nodes;
		expect(nodes.map((n) => n.node.id)).toEqual([B]);
	});
});

describe("createRoadmap checks a new statusConfig", () => {
	it("refuses a custom id without a category, naming the id", async () => {
		const r = await handleAgentRequest("createRoadmap", {
			statusConfig: [
				{ id: "not-started", label: "Not Started" },
				{ id: "qa", label: "QA" },
			],
		});
		expect(r).toMatchObject({ ok: false, code: "invalid_input" });
		expect((r as { error: string }).error).toContain('"qa"');
		expect(useRoadmapStore.getState().schema?.title).toBe("Custom");
	});

	it("takes a custom id with a category", async () => {
		const statusConfig = [
			{ id: "todo", label: "To do", category: "open" },
			{ id: "qa", label: "QA", category: "active" },
		];
		const r = await handleAgentRequest("createRoadmap", { statusConfig });
		expect(r.ok).toBe(true);
		expect(useRoadmapStore.getState().schema?.statusConfig).toEqual(
			statusConfig,
		);
	});

	it("puts the root on the new list's default open status, a declared one", async () => {
		const statusConfig = [
			{ id: "todo", label: "Todo", category: "open" as const },
			{ id: "done", label: "Done", category: "done" as const },
		];
		const r = await handleAgentRequest("createRoadmap", { statusConfig });
		expect(r.ok).toBe(true);
		const schema = useRoadmapStore.getState().schema;
		expect(schema?.nodes[0].status).toBe("todo");
		expect(isDeclaredStatus({ statusConfig }, "todo")).toBe(true);
	});

	it("the invalid-statusConfig hint names the rules that exist now", async () => {
		const r = await handleAgentRequest("createRoadmap", {
			statusConfig: [
				{ id: "todo", label: "Todo", category: "open" },
				{ id: "todo", label: "Again", category: "done" },
			],
		});
		expect(r).toMatchObject({
			ok: false,
			code: "invalid_input",
			hint: NEW_STATUS_CONFIG_HINT,
		});
		expect((r as { error: string }).error).toContain('"todo"');
	});

	it("gives a roadmap without statusConfig the five-status set", async () => {
		const r = await handleAgentRequest("createRoadmap", { title: "New" });
		expect(r.ok).toBe(true);
		expect(useRoadmapStore.getState().schema?.statusConfig).toEqual(
			NEW_ROADMAP_STATUS_CONFIG,
		);
	});
});
