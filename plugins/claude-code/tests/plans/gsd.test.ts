import { describe, expect, it } from "vitest";
import { gsdReader } from "../../src/plans/readers/gsd";
import type { PlanNode } from "../../src/plans/types";

const read = (files: Record<string, string>) =>
	gsdReader.read(
		Object.entries(files).map(([path, text]) => ({
			path: `.planning/${path}`,
			text,
		})),
	).nodes;

const brief = (nodes: PlanNode[]): unknown[] =>
	nodes.map((n) => [
		n.title,
		n.status,
		...(n.children?.length ? [brief(n.children)] : []),
	]);

describe("gsd reader", () => {
	it("claims plan files but not templates", () => {
		expect(gsdReader.matches(".planning/phases/01-a/01-01-PLAN.md")).toBe(true);
		expect(gsdReader.matches("templates/.planning/ROADMAP.md")).toBe(false);
		expect(gsdReader.matches(".planning/PROJECT.md")).toBe(false);
	});

	it("derives statuses from ticks, summaries and STATE.md", () => {
		const nodes = read({
			"ROADMAP.md": [
				"- [x] **Phase 1: Base** - setup",
				"- [ ] **Phase 2: Core** - work",
				"### Phase 2: Core",
				"- [ ] 02-01: Parser",
				"- [ ] 02-02: Writer",
			].join("\n"),
			"STATE.md": "Phase: 2 of 2 (Core)\nPlan: 2 of 2\nStatus: In progress\n",
			"phases/02-core/02-01-PLAN.md":
				'<task type="auto">\n  <name>Task 1: Parse</name>\n</task>',
			"phases/02-core/02-01-SUMMARY.md": "done",
		});
		expect(brief(nodes)).toEqual([
			["Base", "complete"],
			[
				"Core",
				"in-progress",
				[
					["Parser", "complete", [["Parse", "complete"]]],
					["Writer", "in-progress"],
				],
			],
		]);
	});

	it("does not repeat phases that a later archive lists again", () => {
		const nodes = read({
			"milestones/v1.0-ROADMAP.md": "### Phase 1: Base",
			"milestones/v1.1-ROADMAP.md": "- [x] Phase 1: Base\n- [x] Phase 2: Next",
		});
		expect(nodes.map((n) => n.children?.length)).toEqual([1, 1]);
	});

	it("takes a milestone's state from its markers, not its description", () => {
		const [milestone] = read({
			"ROADMAP.md":
				"## Milestones\n- **v2.0 Beta** - polish, some items deferred (active)",
		});
		expect(milestone.status).toBe("in-progress");
	});
});
