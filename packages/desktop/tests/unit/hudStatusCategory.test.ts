import { describe, expect, it } from "vitest";
import {
	STATUS_CATEGORIES as CORE_CATEGORIES,
	categoryOf as coreCategoryOf,
	defaultStatusFor as coreDefaultStatusFor,
	LEGACY_STATUS_CONFIG,
	NEW_ROADMAP_STATUS_CONFIG,
} from "../../../../packages/core/src/statusCategory";
import {
	categoryOf,
	defaultStatusFor,
	STATUS_CATEGORIES,
} from "../../../../plugins/roadraven-hud/hooks/roadmap";

// The pane mod is installed on its own and its test runner refuses imports from outside the
// plugin's folder, so it keeps a copy of core's category rule. This pins the copy to core.
describe("roadraven-hud status categories match core", () => {
	it("has core's categories", () => {
		expect([...STATUS_CATEGORIES]).toEqual([...CORE_CATEGORIES]);
	});

	it("reads a roadmap without statusConfig as core does: built-in ids and defaults", () => {
		for (const s of LEGACY_STATUS_CONFIG)
			expect(categoryOf([], s.id)).toBe(s.category);
		for (const c of CORE_CATEGORIES)
			expect(defaultStatusFor([], c)).toBe(coreDefaultStatusFor({}, c));
	});

	it("reads the new-roadmap set as core does: categories and defaults", () => {
		const config = [...NEW_ROADMAP_STATUS_CONFIG];
		for (const s of config)
			expect(categoryOf(config, s.id)).toBe(
				coreCategoryOf({ statusConfig: config }, s.id),
			);
		for (const c of CORE_CATEGORIES)
			expect(defaultStatusFor(config, c)).toBe(
				coreDefaultStatusFor({ statusConfig: config }, c),
			);
	});

	it("reads entries without a category (an older app) as core does; an undeclared id reads open", () => {
		const config = [
			...LEGACY_STATUS_CONFIG.map(({ id, label }) => ({ id, label })),
			{ id: "custom", label: "Custom" },
		];
		for (const s of config)
			expect(categoryOf(config, s.id)).toBe(
				coreCategoryOf({ statusConfig: config }, s.id),
			);
		expect(coreCategoryOf({ statusConfig: config }, "gone")).toBeUndefined();
		expect(categoryOf(config, "gone")).toBe("open");
	});
});
