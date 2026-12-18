import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	NewStatusConfigSchema,
	RoadmapSchemaSchema,
	StatusConfigSchema,
} from "../../../../packages/core/src/schema";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../packages/core/src/statusCategory";

// A real four-status document: every node status is one of the built-in four,
// and its statusConfig lists them without a category (as every file written
// before status categories does).
const richTreeText = readFileSync(
	resolve(__dirname, "../fixtures/rich-tree.json"),
	"utf-8",
);

/** Parse, then serialise the parsed value the way a save does. */
function roundTrip(raw: unknown): string {
	return JSON.stringify(RoadmapSchemaSchema.parse(raw), null, 2);
}

const node = (id: string, status: unknown, children?: unknown[]) => ({
	id,
	title: id,
	status,
	...(children ? { children } : {}),
});

describe("statusConfig entry category", () => {
	it("accepts one of the four categories on any id", () => {
		for (const category of ["open", "active", "waiting", "done"]) {
			const result = StatusConfigSchema.safeParse({
				id: "review",
				label: "Review",
				category,
			});
			expect(result.success).toBe(true);
		}
	});

	it("rejects a category outside the four", () => {
		const result = StatusConfigSchema.safeParse({
			id: "review",
			label: "Review",
			category: "paused",
		});
		expect(result.success).toBe(false);
	});

	it("loads an old custom entry without a category and adds nothing", () => {
		const entry = { id: "done", label: "Done", color: "#0f0" };
		const result = StatusConfigSchema.safeParse(entry);
		expect(result.success).toBe(true);
		expect(result.data).toEqual(entry);
		expect(Object.keys(result.data ?? {})).toEqual(["id", "label", "color"]);
	});
});

describe("NewStatusConfigSchema (write side)", () => {
	it("lets the four built-in ids leave the category out", () => {
		const result = NewStatusConfigSchema.safeParse(
			["not-started", "in-progress", "completed", "blocked"].map((id) => ({
				id,
				label: id,
			})),
		);
		expect(result.success).toBe(true);
	});

	it("accepts the default set for new roadmaps", () => {
		expect(
			NewStatusConfigSchema.safeParse([...NEW_ROADMAP_STATUS_CONFIG]).success,
		).toBe(true);
	});

	it("rejects a custom id without a category, naming the id", () => {
		const result = NewStatusConfigSchema.safeParse([
			{ id: "not-started", label: "Not Started" },
			{ id: "review", label: "Review" },
		]);
		expect(result.success).toBe(false);
		const issue = result.error?.issues[0];
		expect(issue?.path).toEqual([1, "category"]);
		expect(issue?.message).toContain('"review"');
	});
});

describe("node status is checked against the roadmap's statuses", () => {
	const withReview = (status: string) => ({
		version: "1.0",
		title: "T",
		statusConfig: [
			{ id: "not-started", label: "Not Started" },
			{ id: "review", label: "Review", category: "active" },
		],
		nodes: [
			node("root", "not-started", [node("a", "review"), node("b", status)]),
		],
	});

	it("accepts a custom status the roadmap declares", () => {
		expect(RoadmapSchemaSchema.safeParse(withReview("review")).success).toBe(
			true,
		);
	});

	it("rejects a status the roadmap does not declare, naming the id and node path", () => {
		const result = RoadmapSchemaSchema.safeParse(withReview("shipped"));
		expect(result.success).toBe(false);
		const issue = result.error?.issues[0];
		expect(issue?.path).toEqual(["nodes", 0, "children", 1, "status"]);
		expect(issue?.message).toContain('"shipped"');
		expect(issue?.message).toContain("nodes.0.children.1");
	});

	it("without statusConfig, accepts the four and rejects anything else", () => {
		const base = { version: "1.0", title: "T" };
		for (const status of [
			"not-started",
			"in-progress",
			"completed",
			"blocked",
		]) {
			const doc = { ...base, nodes: [node("a", status)] };
			expect(RoadmapSchemaSchema.safeParse(doc).success).toBe(true);
		}
		const bad = RoadmapSchemaSchema.safeParse({
			...base,
			nodes: [node("a", "review")],
		});
		expect(bad.success).toBe(false);
		expect(bad.error?.issues[0].path).toEqual(["nodes", 0, "status"]);
		expect(bad.error?.issues[0].message).toContain('"review"');
	});

	it("rejects a status that is not a string", () => {
		const result = RoadmapSchemaSchema.safeParse({
			version: "1.0",
			title: "T",
			nodes: [node("a", 5)],
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues[0].path).toEqual(["nodes", 0, "status"]);
	});

	it("keeps accepting a built-in status that an old, partial statusConfig leaves out", () => {
		const doc = {
			version: "1.0",
			title: "T",
			statusConfig: [
				{ id: "not-started", label: "Not Started" },
				{ id: "in-progress", label: "In Progress", color: "#4a9eff" },
			],
			nodes: [node("a", "completed")],
		};
		expect(RoadmapSchemaSchema.safeParse(doc).success).toBe(true);
	});

	it("accepts a node on an old custom entry without a category", () => {
		const doc = {
			version: "1.0",
			title: "T",
			statusConfig: [{ id: "done", label: "Done" }],
			nodes: [node("a", "done")],
		};
		expect(RoadmapSchemaSchema.safeParse(doc).success).toBe(true);
	});
});

describe("round trip", () => {
	it("an old file with statusConfig parses and saves unchanged", () => {
		const raw = JSON.parse(richTreeText);
		expect(roundTrip(raw)).toBe(JSON.stringify(raw, null, 2));
	});

	it("the same old file without statusConfig parses and saves unchanged", () => {
		const raw = JSON.parse(richTreeText);
		delete raw.statusConfig;
		expect(roundTrip(raw)).toBe(JSON.stringify(raw, null, 2));
	});

	it("an old file with a custom entry without a category saves unchanged", () => {
		const raw = {
			version: "1.0",
			title: "T",
			statusConfig: [{ id: "done", label: "Done", color: "#0f0" }],
			nodes: [node("a", "done")],
		};
		expect(roundTrip(raw)).toBe(JSON.stringify(raw, null, 2));
	});

	it("a file with a custom status and category round-trips", () => {
		const raw = {
			version: "1.0",
			title: "T",
			statusConfig: [
				{ id: "not-started", label: "Not Started" },
				{
					id: "review",
					label: "In Review",
					color: "#b48cff",
					category: "active",
				},
				{ id: "completed", label: "Done", category: "done" },
			],
			nodes: [node("root", "review", [node("a", "completed")])],
		};
		expect(roundTrip(raw)).toBe(JSON.stringify(raw, null, 2));
	});
});
