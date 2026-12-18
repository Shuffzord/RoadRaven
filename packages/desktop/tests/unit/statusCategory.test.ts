import { describe, expect, it } from "vitest";
import { RoadmapSchemaSchema } from "../../../../packages/core/src/schema";
import {
	categoryOf,
	defaultStatusFor,
	isActive,
	isDeclaredStatus,
	isDone,
	isKnownStatus,
	isWaiting,
	LEGACY_STATUS_CONFIG,
	NEW_ROADMAP_STATUS_CONFIG,
	STATUS_CATEGORIES,
	statusListOf,
} from "../../../../packages/core/src/statusCategory";

const noConfig = {};
const delivery = { statusConfig: NEW_ROADMAP_STATUS_CONFIG };
const custom = {
	statusConfig: [
		{ id: "not-started", label: "Not Started" },
		{ id: "qa", label: "QA", category: "waiting" as const },
		{ id: "blocked", label: "Blocked", category: "active" as const },
	],
};

describe("categoryOf", () => {
	it("gives the four built-in ids their default category without a config", () => {
		expect(categoryOf(noConfig, "not-started")).toBe("open");
		expect(categoryOf(noConfig, "in-progress")).toBe("active");
		expect(categoryOf(noConfig, "blocked")).toBe("waiting");
		expect(categoryOf(noConfig, "completed")).toBe("done");
	});

	it("uses the entry's own category, which wins over the default", () => {
		expect(categoryOf(custom, "qa")).toBe("waiting");
		expect(categoryOf(custom, "blocked")).toBe("active");
		expect(categoryOf(custom, "not-started")).toBe("open");
	});

	it("is undefined for an id the roadmap does not know", () => {
		expect(categoryOf(noConfig, "review")).toBeUndefined();
		expect(categoryOf(custom, "review")).toBeUndefined();
		expect(categoryOf(noConfig, "constructor")).toBeUndefined();
		expect(isKnownStatus(custom, "review")).toBe(false);
		expect(isKnownStatus(custom, "qa")).toBe(true);
	});
});

describe("old custom entry without a category", () => {
	const old = { statusConfig: [{ id: "done", label: "Done" }] };

	it("reads as open and stays loadable", () => {
		expect(categoryOf(old, "done")).toBe("open");
		expect(isKnownStatus(old, "done")).toBe(true);
	});
});

describe("statusListOf / isDeclaredStatus", () => {
	it("gives the four built-in statuses for no config or an empty one", () => {
		expect(statusListOf(noConfig)).toEqual(LEGACY_STATUS_CONFIG);
		expect(statusListOf({ statusConfig: [] })).toEqual(LEGACY_STATUS_CONFIG);
	});

	it("gives the config entries, in order, with categories resolved", () => {
		const partial = {
			statusConfig: [
				{ id: "not-started", label: "Not Started" },
				{ id: "qa", label: "QA", category: "waiting" as const },
				{ id: "done", label: "Done", color: "#0f0" },
			],
		};
		expect(statusListOf(partial)).toEqual([
			{ id: "not-started", label: "Not Started", category: "open" },
			{ id: "qa", label: "QA", category: "waiting" },
			{ id: "done", label: "Done", color: "#0f0", category: "open" },
		]);
		expect(partial.statusConfig[0]).not.toHaveProperty("category");
	});

	it("answers declared only for ids in that list", () => {
		expect(isDeclaredStatus(delivery, "building")).toBe(true);
		expect(isDeclaredStatus(delivery, "in-progress")).toBe(false);
		expect(isKnownStatus(delivery, "in-progress")).toBe(true);
		expect(isDeclaredStatus(noConfig, "in-progress")).toBe(true);
		expect(isDeclaredStatus(noConfig, "review")).toBe(false);
	});
});

describe("isDone / isActive / isWaiting", () => {
	it("answer by category, not by id", () => {
		expect(isDone(delivery, "completed")).toBe(true);
		expect(isActive(delivery, "building")).toBe(true);
		expect(isActive(delivery, "review")).toBe(true);
		expect(isWaiting(delivery, "blocked")).toBe(true);
		expect(isWaiting(custom, "qa")).toBe(true);
		expect(isWaiting(custom, "blocked")).toBe(false);
		expect(isActive(custom, "blocked")).toBe(true);
		expect(isDone(delivery, "review")).toBe(false);
		expect(isDone(noConfig, "unknown")).toBe(false);
	});
});

describe("defaultStatusFor", () => {
	it("picks the first statusConfig entry of the category", () => {
		expect(defaultStatusFor(delivery, "active")).toBe("building");
		expect(defaultStatusFor(delivery, "open")).toBe("not-started");
		expect(defaultStatusFor(custom, "waiting")).toBe("qa");
	});

	it("falls back to the built-in status of the category", () => {
		for (const entry of LEGACY_STATUS_CONFIG) {
			expect(defaultStatusFor(noConfig, entry.category)).toBe(entry.id);
		}
		expect(defaultStatusFor(custom, "done")).toBe("completed");
	});
});

describe("status sets", () => {
	it("the four-status set is today's four, in enum order, one per category", () => {
		expect(LEGACY_STATUS_CONFIG.map((e) => [e.id, e.category])).toEqual([
			["not-started", "open"],
			["in-progress", "active"],
			["completed", "done"],
			["blocked", "waiting"],
		]);
	});

	it("the new-roadmap set is D-2's five statuses", () => {
		expect(NEW_ROADMAP_STATUS_CONFIG.map((e) => [e.id, e.category])).toEqual([
			["not-started", "open"],
			["building", "active"],
			["review", "active"],
			["blocked", "waiting"],
			["completed", "done"],
		]);
	});

	it("both sets are valid statusConfig and cover every category", () => {
		for (const statusConfig of [
			LEGACY_STATUS_CONFIG,
			NEW_ROADMAP_STATUS_CONFIG,
		]) {
			const doc = { version: "1.0", title: "T", statusConfig, nodes: [] };
			expect(RoadmapSchemaSchema.safeParse(doc).success).toBe(true);
			const categories = new Set(statusConfig.map((e) => e.category));
			expect([...categories].sort()).toEqual([...STATUS_CATEGORIES].sort());
		}
	});
});
