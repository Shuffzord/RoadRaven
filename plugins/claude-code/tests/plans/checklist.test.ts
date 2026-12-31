import { describe, expect, it } from "vitest";
import { checklistReader } from "../../src/plans/readers/checklist";
import type { PlanNode } from "../../src/plans/types";

const read = (text: string, path = "TODO.md") =>
	checklistReader.read([{ path, text }]).nodes;

const lines = (nodes: PlanNode[], depth = 0): string[] =>
	nodes.flatMap((n) => [
		`${"  ".repeat(depth)}${n.status} ${n.title}`,
		...lines(n.children ?? [], depth + 1),
	]);

describe("checklist reader", () => {
	it("claims plan files but no templates or tool source", () => {
		for (const path of [
			"TODO.md",
			"docs/ROADMAP.md",
			"a/migration-plan.md",
			"docs/plans/2025-01-01-x.md",
		])
			expect(checklistReader.matches(path), path).toBe(true);
		for (const path of [
			"README.md",
			"templates/TODO.md",
			"todo-template.md",
			".claude/commands/task.md",
			".planning/ROADMAP.md",
			"src/explain.md",
		])
			expect(checklistReader.matches(path), path).toBe(false);
	});

	it("builds file > headings > nested items with derived statuses", () => {
		const nodes = read(`# My project
## Phase 1
- [x] One
- [ ] Two
  * [X] Two a
  * [ ] Two b
## Later
1. [~] Three
2) [-] Four
## Notes
Just prose.
- not tracked
`);
		expect(lines(nodes)).toEqual([
			"in-progress TODO.md",
			"  in-progress Phase 1",
			"    done One",
			"    in-progress Two",
			"      done Two a",
			"      not-started Two b",
			"  in-progress Later",
			"    in-progress Three",
			"    in-progress Four",
		]);
	});

	it("ignores boxes in code fences, comments and frontmatter", () => {
		const nodes = read(`---
list: "- [ ] no"
---
Write \`<!--\` to hide things.
- [ ] yes
<!--
- [ ] no
-->
\`\`\`\`md
\`\`\`
- [ ] no
\`\`\`\`
- [x] also
`);
		expect(nodes[0].children?.map((n) => n.title)).toEqual(["yes", "also"]);
	});

	it("keeps status, progress and issue noise out of titles, not numbers", () => {
		const nodes = read(`## ✅ Phase 1: Setup (Completed)
- [ ] T001 **Create** [the repo](http://x) (#12)
- [ ] 1.2 Add CI - done 2025-01-01
## Phase 2 🚧
`);
		const [done, started] = nodes[0].children ?? [];
		expect(done.title).toBe("Phase 1: Setup");
		expect(done.children?.map((n) => [n.key, n.title])).toEqual([
			["T001", "T001 Create the repo"],
			["1.2", "1.2 Add CI"],
		]);
		expect([started.title, started.status]).toEqual(["Phase 2", "in-progress"]);
	});

	it("reads marks the way the file's legend says", () => {
		const nodes = read(`Legend: [-] skipped, [!] blocked

- [-] a
- [!] b
`);
		expect(nodes[0].children?.map((n) => n.status)).toEqual([
			"cancelled",
			"blocked",
		]);
	});

	it("shows nothing for a file with no task, whatever its name", () => {
		expect(read("# Roadmap\n## Q1\n## Q2\n", "ROADMAP.md")).toEqual([]);
		expect(read("", "TODO.md")).toEqual([]);
	});

	it("drops a loosely named file that tracks nothing", () => {
		expect(read("# How query plans work\n", "docs/query-plan.md")).toEqual([]);
	});
});

describe("checklist titles", () => {
	it("keep the user's words, whatever looks like a number", () => {
		const titles = [
			"S3 bucket setup",
			"HTTP2 support",
			"2.0 migration guide",
			"Q3 planning",
			"ISO8601 dates",
			"Release (blocked by legal)",
		];
		const text = titles.map((t) => `- [ ] ${t}`).join("\n");
		const { nodes } = checklistReader.read([{ path: "TODO.md", text }]);
		expect(nodes[0].children?.map((n) => n.title)).toEqual(titles);
	});
});

describe("checklist blocks", () => {
	const tree = (text: string) =>
		lines(checklistReader.read([{ path: "TODO.md", text }]).nodes);

	it("does not nest a quoted item under the one before", () => {
		expect(tree("- [ ] one\n> - [ ] quoted\n").slice(1)).toEqual([
			"  not-started one",
			"  not-started quoted",
		]);
	});

	it("reads underlined headings", () => {
		const all = tree(
			"Release\n=======\n\nDocs\n----\n- [ ] one\n\nTests\n-----\n- [ ] two\n\n---\n",
		);
		expect(all.map((l) => l.trim().replace(/^\S+ /, ""))).toEqual([
			"TODO.md",
			"Docs",
			"one",
			"Tests",
			"two",
		]);
	});
});
