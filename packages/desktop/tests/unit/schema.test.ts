import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { RoadmapNode } from "../../../../packages/core/src/schema";
// Use relative path since workspace alias may not resolve in vitest
import {
	NodeStatusSchema,
	RoadmapNodeSchema,
	RoadmapSchemaSchema,
	StatusConfigSchema,
	TypeConfigSchema,
} from "../../../../packages/core/src/schema";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";

describe("NodeStatusSchema", () => {
	it("accepts valid status values", () => {
		for (const status of [
			"not-started",
			"in-progress",
			"completed",
			"blocked",
		]) {
			const result = NodeStatusSchema.safeParse(status);
			expect(result.success).toBe(true);
		}
	});

	it("rejects invalid status value", () => {
		const result = NodeStatusSchema.safeParse("invalid-status");
		expect(result.success).toBe(false);
	});
});

describe("StatusConfigSchema", () => {
	it("validates statusConfig with id + label + optional color", () => {
		const result = StatusConfigSchema.safeParse({
			id: "not-started",
			label: "Not Started",
		});
		expect(result.success).toBe(true);

		const withColor = StatusConfigSchema.safeParse({
			id: "blocked",
			label: "Blocked",
			color: "#ef4444",
		});
		expect(withColor.success).toBe(true);
	});
});

describe("TypeConfigSchema", () => {
	it("validates typeConfig with id + label", () => {
		const result = TypeConfigSchema.safeParse({
			id: "milestone",
			label: "Milestone",
		});
		expect(result.success).toBe(true);
	});
});

describe("RoadmapNodeSchema", () => {
	const minimalNode = {
		id: VALID_UUID,
		title: "Test Node",
		status: "not-started",
	};

	it("validates a minimal node", () => {
		const result = RoadmapNodeSchema.safeParse(minimalNode);
		expect(result.success).toBe(true);
	});

	it("validates recursive children correctly (3 levels deep)", () => {
		const deepNode = {
			id: VALID_UUID,
			title: "Root",
			status: "in-progress",
			children: [
				{
					id: "550e8400-e29b-41d4-a716-446655440001",
					title: "Level 1",
					status: "completed",
					children: [
						{
							id: "550e8400-e29b-41d4-a716-446655440002",
							title: "Level 2",
							status: "blocked",
							children: [
								{
									id: "550e8400-e29b-41d4-a716-446655440003",
									title: "Level 3",
									status: "not-started",
								},
							],
						},
					],
				},
			],
		};
		const result = RoadmapNodeSchema.safeParse(deepNode);
		expect(result.success).toBe(true);
	});

	it("accepts optional fields when absent", () => {
		const result = RoadmapNodeSchema.safeParse(minimalNode);
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.notes).toBeUndefined();
			expect(result.data.metadata).toBeUndefined();
			expect(result.data.createdAt).toBeUndefined();
			expect(result.data.updatedAt).toBeUndefined();
			expect(result.data.type).toBeUndefined();
			expect(result.data.plugin).toBeUndefined();
			expect(result.data.subscribe).toBeUndefined();
		}
	});

	it("accepts $ref field as optional string", () => {
		const nodeWithRef = {
			...minimalNode,
			$ref: "./other-schema.json",
		};
		const result = RoadmapNodeSchema.safeParse(nodeWithRef);
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.$ref).toBe("./other-schema.json");
		}
	});

	it("accepts all optional fields when present", () => {
		const fullNode = {
			...minimalNode,
			type: "milestone",
			notes: "Some notes",
			createdAt: "2026-04-15T10:00:00Z",
			updatedAt: "2026-04-15T11:00:00Z",
			metadata: { priority: "high", assignee: "Claude" },
			plugin: { id: "test-plugin" },
			subscribe: { source: "ws://localhost:8080" },
		};
		const result = RoadmapNodeSchema.safeParse(fullNode);
		expect(result.success).toBe(true);
	});
});

describe("RoadmapSchemaSchema", () => {
	it("validates a well-formed roadmap schema and returns typed data", () => {
		const validSchema = {
			version: "1.0",
			title: "Test Roadmap",
			nodes: [
				{
					id: VALID_UUID,
					title: "Root Node",
					status: "in-progress",
				},
			],
		};
		const result = RoadmapSchemaSchema.safeParse(validSchema);
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.version).toBe("1.0");
			expect(result.data.title).toBe("Test Roadmap");
			expect(result.data.nodes).toHaveLength(1);
			expect(result.data.nodes[0].title).toBe("Root Node");
		}
	});

	it("rejects malformed JSON with issues array", () => {
		const result = RoadmapSchemaSchema.safeParse({});
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues.length).toBeGreaterThan(0);
		}
	});

	// v0.8.3 Phase 4 (A3): themeConfig / THEME-04 is gone. A file written
	// with one still parses; the value is carried through untouched.
	it("a file carrying a legacy themeConfig still parses", () => {
		const themeConfig = {
			statusColors: { "in-progress": "#4a9eff" },
			nodeRadius: 8,
		};
		const schema = {
			version: "1.0",
			title: "Themed Roadmap",
			themeConfig,
			nodes: [
				{
					id: VALID_UUID,
					title: "Root",
					status: "not-started",
				},
			],
		};
		const result = RoadmapSchemaSchema.safeParse(schema);
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.themeConfig).toEqual(themeConfig);
		}
	});

	it("validates with statusConfig array", () => {
		const schema = {
			version: "1.0",
			title: "Configured Roadmap",
			statusConfig: [
				{ id: "not-started", label: "Not Started" },
				{ id: "in-progress", label: "In Progress", color: "#4a9eff" },
			],
			nodes: [
				{
					id: VALID_UUID,
					title: "Root",
					status: "completed",
				},
			],
		};
		const result = RoadmapSchemaSchema.safeParse(schema);
		expect(result.success).toBe(true);
	});

	it("validates with typeConfig array", () => {
		const schema = {
			version: "1.0",
			title: "Typed Roadmap",
			typeConfig: [
				{ id: "milestone", label: "Milestone" },
				{ id: "task", label: "Task" },
			],
			nodes: [
				{
					id: VALID_UUID,
					title: "Root",
					status: "not-started",
				},
			],
		};
		const result = RoadmapSchemaSchema.safeParse(schema);
		expect(result.success).toBe(true);
	});
});

// -- Sample schema validation tests ------------------------------------------
//
// `samples/*.json` is user-facing and gets mutated during manual UAT — never
// assert on its content. The two tests here only verify that the schema still
// parses; content-shape assertions (depth, status coverage) moved to
// `../fixtures/` so they stay stable across UAT sessions.

const SAMPLES_DIR = resolve(__dirname, "../../../../samples");
const FIXTURES_DIR = resolve(__dirname, "../fixtures");

function getMaxDepth(nodes: RoadmapNode[], currentDepth = 1): number {
	let max = currentDepth;
	for (const node of nodes) {
		if (node.children && node.children.length > 0) {
			const childDepth = getMaxDepth(node.children, currentDepth + 1);
			if (childDepth > max) max = childDepth;
		}
	}
	return max;
}

function collectStatuses(nodes: RoadmapNode[]): Set<string> {
	const statuses = new Set<string>();
	for (const node of nodes) {
		statuses.add(node.status);
		if (node.children) {
			for (const s of collectStatuses(node.children)) {
				statuses.add(s);
			}
		}
	}
	return statuses;
}

describe("Sample schemas", () => {
	const helloWorldPath = resolve(SAMPLES_DIR, "hello-world.json");
	const gettingStartedPath = resolve(SAMPLES_DIR, "getting-started.json");

	it("hello-world.json validates against RoadmapSchemaSchema", () => {
		const raw = JSON.parse(readFileSync(helloWorldPath, "utf-8"));
		const result = RoadmapSchemaSchema.safeParse(raw);
		expect(result.success).toBe(true);
	});

	it("getting-started.json validates against RoadmapSchemaSchema", () => {
		const raw = JSON.parse(readFileSync(gettingStartedPath, "utf-8"));
		const result = RoadmapSchemaSchema.safeParse(raw);
		expect(result.success).toBe(true);
	});
});

describe("Rich-tree fixture (depth + status coverage)", () => {
	// Fixture lives under tests/fixtures/ so UAT mutations to samples/*.json
	// can't break these contracts. If you need a new shape, extend the fixture
	// (or add a new one next to it) — don't point back at samples/.
	const fixturePath = resolve(FIXTURES_DIR, "rich-tree.json");
	const raw = JSON.parse(readFileSync(fixturePath, "utf-8"));
	const result = RoadmapSchemaSchema.safeParse(raw);

	it("validates against RoadmapSchemaSchema", () => {
		expect(result.success).toBe(true);
	});

	it("has nodes at depth >= 3", () => {
		if (!result.success) throw new Error("fixture failed to parse");
		expect(getMaxDepth(result.data.nodes)).toBeGreaterThanOrEqual(3);
	});

	it("contains at least one node of each status", () => {
		if (!result.success) throw new Error("fixture failed to parse");
		const statuses = collectStatuses(result.data.nodes);
		expect(statuses.has("not-started")).toBe(true);
		expect(statuses.has("in-progress")).toBe(true);
		expect(statuses.has("completed")).toBe(true);
		expect(statuses.has("blocked")).toBe(true);
	});
});

describe("Schema validation — negative cases", () => {
	it("rejects node with empty title", () => {
		const node = { id: crypto.randomUUID(), title: "", status: "not-started" };
		const result = RoadmapNodeSchema.safeParse(node);
		expect(result.success).toBe(false);
	});

	// A node alone accepts any status string; the roadmap checks it against
	// its statusConfig (status categories, st-core).
	it("rejects node with invalid status", () => {
		const schema = {
			version: "1.0",
			title: "Test",
			nodes: [
				{ id: crypto.randomUUID(), title: "Test", status: "invalid-status" },
			],
		};
		const result = RoadmapSchemaSchema.safeParse(schema);
		expect(result.success).toBe(false);
	});

	it("rejects schema with missing version", () => {
		const schema = { title: "Test", nodes: [] };
		const result = RoadmapSchemaSchema.safeParse(schema);
		expect(result.success).toBe(false);
	});

	it("rejects schema with missing title", () => {
		const schema = { version: "1.0", nodes: [] };
		const result = RoadmapSchemaSchema.safeParse(schema);
		expect(result.success).toBe(false);
	});

	it("rejects schema with missing nodes", () => {
		const schema = { version: "1.0", title: "Test" };
		const result = RoadmapSchemaSchema.safeParse(schema);
		expect(result.success).toBe(false);
	});
});

// v0.7 Phase 4 follow-up — node ids may be caller-supplied slugs, not just
// UUIDs. The save/load gates validate against RoadmapNodeSchema, so a
// UUID-only id here made slug-id nodes unsaveable (live-repro: autosave
// rejected "nodes.0.children.6.id: Invalid UUID" after createNode with a
// slug id succeeded).
describe("Node id — slug or UUID", () => {
	const base = { title: "X", status: "not-started" };

	it("accepts a slug id", () => {
		const result = RoadmapNodeSchema.safeParse({
			...base,
			id: "v07-test-sandbox",
		});
		expect(result.success).toBe(true);
	});

	it("accepts a UUID id", () => {
		const result = RoadmapNodeSchema.safeParse({
			...base,
			id: crypto.randomUUID(),
		});
		expect(result.success).toBe(true);
	});

	it("rejects ids with a leading separator, spaces, or over 64 chars", () => {
		for (const id of ["-leading", "has space", "a".repeat(65), ""]) {
			const result = RoadmapNodeSchema.safeParse({ ...base, id });
			expect(result.success).toBe(false);
		}
	});
});

// v0.9.3 — typed branch / pull request / verified commit link.
describe("Node git link", () => {
	const parseGit = (git: unknown) =>
		RoadmapNodeSchema.safeParse({
			id: "a",
			title: "X",
			status: "not-started",
			git,
		});

	it("keeps a full link and a partial one", () => {
		const full = {
			repo: "Shuffzord/RoadRaven",
			branch: "feat/web-push",
			pr: 209,
			head: "bb7a311e318d",
			auto: {
				at: "2026-12-14T16:02:00Z",
				from: "in-progress",
				to: "completed",
			},
		};
		expect(parseGit(full).data?.git).toEqual(full);
		expect(parseGit({ branch: "main" }).data?.git).toEqual({ branch: "main" });
	});

	it.each([
		["pr", ["209", 0, -1, 1.5]],
		["head", ["abc123", "not hex!", "a".repeat(41)]],
		["repo", ["RoadRaven", "a/b/c", "https://github.com/a/b"]],
		["branch", ["", "two words"]],
		["auto", [{ at: "yesterday", from: "a", to: "b" }, { from: "a" }]],
	])("rejects an invalid %s", (key, values) => {
		for (const value of values) {
			const result = parseGit({ [key]: value });
			expect(result.success).toBe(false);
			expect(result.error?.issues[0].path.slice(0, 2)).toEqual(["git", key]);
		}
	});
});

// Phase 4 Wave 0 — PLUG-09 additions (D-26).
// plugin and subscribe are z.unknown().optional() — confirm they stay permissive.
describe("PLUG-09: plugin/subscribe fields", () => {
	it("accepts plugin as unknown optional", () => {
		const node = {
			id: crypto.randomUUID(),
			title: "X",
			status: "not-started",
			plugin: { id: "anything", weird: true },
		};
		const result = RoadmapNodeSchema.safeParse(node);
		expect(result.success).toBe(true);
	});
	it("accepts subscribe as unknown optional", () => {
		const node = {
			id: crypto.randomUUID(),
			title: "X",
			status: "not-started",
			subscribe: { endpoint: "xyz" },
		};
		const result = RoadmapNodeSchema.safeParse(node);
		expect(result.success).toBe(true);
	});
	it("accepts unknown plugin.id silently (no warning)", () => {
		const node = {
			id: crypto.randomUUID(),
			title: "X",
			status: "not-started",
			plugin: { id: "nonexistent-plugin-xyz" },
		};
		const result = RoadmapNodeSchema.safeParse(node);
		expect(result.success).toBe(true);
	});
});
