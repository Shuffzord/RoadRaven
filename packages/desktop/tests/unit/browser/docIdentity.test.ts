// Browser mode: the key a document goes by between the host and its tabs.
import { describe, expect, it } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import {
	docKeyOf,
	fileOfKey,
	isUntitledKey,
	NO_DOCUMENT,
	untitledKey,
} from "../../../../../shared/docIdentity";

const PLAN: RoadmapSchema = {
	version: "1.0",
	title: "Plan",
	nodes: [
		{ id: "R", title: "Root", status: "not-started" },
		{ id: "S", title: "Second", status: "not-started" },
	],
};
const FILE = "/work/plan.json";

describe("docKeyOf", () => {
	it("is the file's path for a saved roadmap", () => {
		const key = docKeyOf({ schema: PLAN, filePath: FILE, isUntitled: false });
		expect(key).toBe(FILE);
		expect(fileOfKey(key)).toBe(FILE);
		expect(isUntitledKey(key)).toBe(false);
	});

	it("names an unsaved roadmap after its first root", () => {
		const key = docKeyOf({ schema: PLAN, filePath: null, isUntitled: true });
		expect(key).toBe("untitled:R");
		expect(key).toBe(untitledKey(PLAN));
		expect(isUntitledKey(key)).toBe(true);
		expect(fileOfKey(key)).toBeNull();
	});

	it("takes a roadmap marked untitled as unsaved whatever path it carries", () => {
		expect(docKeyOf({ schema: PLAN, filePath: FILE, isUntitled: true })).toBe(
			"untitled:R",
		);
	});

	it("is the same word for no document on both sides", () => {
		const key = docKeyOf({ schema: null, filePath: null, isUntitled: false });
		expect(key).toBe(NO_DOCUMENT);
		expect(fileOfKey(key)).toBeNull();
		expect(isUntitledKey(key)).toBe(false);
	});
});

describe("untitledKey", () => {
	it("still is a key for a roadmap without nodes", () => {
		expect(untitledKey({ ...PLAN, nodes: [] })).toBe("untitled:");
	});
});
