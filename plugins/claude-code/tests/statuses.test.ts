// st-mcp: the plugin's tool schemas and the app's Bun gate take any status
// string (the open roadmap decides), findNodes takes a category, and
// hideCompleted stubs nodes by the done category.
import { describe, expect, it } from "vitest";
import { validateToolInput } from "../../../packages/desktop/src/bun/agentToolSchemas";
import {
	CreateNodeInputSchema,
	FindNodesInputSchema,
	UpdateNodeStatusInputSchema,
	UpdateNodesInputSchema,
} from "../src/tools/schemas";
import { shapeRoadmap } from "../src/tools/shapeTree";

const STATUS_TEXT = "any status id of the roadmap, or a category name";

// Each case: tool, what it sends, plugin schema, params, whether both sides
// accept it.
const cases = [
	[
		"updateNodeStatus",
		"a custom id",
		UpdateNodeStatusInputSchema,
		{ nodeId: "a", status: "review" },
		true,
	],
	[
		"updateNodeStatus",
		"a category",
		UpdateNodeStatusInputSchema,
		{ nodeId: "a", status: "done" },
		true,
	],
	[
		"updateNodeStatus",
		"an empty status",
		UpdateNodeStatusInputSchema,
		{ nodeId: "a", status: "" },
		false,
	],
	[
		"createNode",
		"a custom id",
		CreateNodeInputSchema,
		{ parentId: "a", title: "T", status: "review" },
		true,
	],
	[
		"updateNodes",
		"a custom id",
		UpdateNodesInputSchema,
		{ updates: [{ nodeId: "a", status: "review" }] },
		true,
	],
	[
		"findNodes",
		"a category",
		FindNodesInputSchema,
		{ category: "active" },
		true,
	],
	[
		"findNodes",
		"a status id as category",
		FindNodesInputSchema,
		{ category: "review" },
		false,
	],
] as const;

describe("status inputs in both tool-schema mirrors", () => {
	it.each(cases)("%s with %s", (tool, _what, schema, params, accepted) => {
		expect(schema.safeParse(params).success).toBe(accepted);
		expect(validateToolInput(tool, { ...params }).ok).toBe(accepted);
	});

	it("findNodes keeps the category on its way to the renderer", () => {
		expect(validateToolInput("findNodes", { category: "waiting" })).toEqual({
			ok: true,
			data: { category: "waiting" },
		});
	});

	it("describes status inputs as roadmap ids or category names", () => {
		const updateItem = UpdateNodesInputSchema.shape.updates.element;
		for (const description of [
			UpdateNodeStatusInputSchema.shape.status.description,
			CreateNodeInputSchema.shape.status.description,
			updateItem.shape.status.description,
		])
			expect(description).toContain(STATUS_TEXT);
	});
});

describe("hideCompleted uses the done category", () => {
	const tree = {
		schema: {
			statusConfig: [
				{ id: "building", label: "Building", category: "active" },
				{ id: "shipped", label: "Shipped", category: "done" },
			],
			nodes: [
				{
					id: "p",
					title: "P",
					status: "shipped",
					children: [{ id: "c", title: "C", status: "shipped", children: [] }],
				},
				{ id: "q", title: "Q", status: "building", children: [] },
			],
		},
	};

	it("stubs a subtree whose statuses are all in done", () => {
		const out = shapeRoadmap(tree, { hideCompleted: true });
		expect(out.schema.nodes[0]).toEqual({
			id: "p",
			title: "P",
			status: "shipped",
			childCount: 1,
		});
		expect(out.schema.nodes[1]).toEqual(tree.schema.nodes[1]);
	});
});
