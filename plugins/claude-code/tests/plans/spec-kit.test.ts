import { describe, expect, it } from "vitest";
import { specKitReader } from "../../src/plans/readers/spec-kit";
import type { PlanNode } from "../../src/plans/types";

const read = (files: Record<string, string>) =>
	specKitReader.read(
		Object.entries(files).map(([path, text]) => ({ path, text })),
	).nodes;

const lines = (nodes: PlanNode[], depth = 0): string[] =>
	nodes.flatMap((n) => [
		`${"  ".repeat(depth)}${n.status} ${n.key ?? "-"} ${n.title}`,
		...lines(n.children ?? [], depth + 1),
	]);

const TASKS = `# Tasks: Photo Albums

## Format: \`[ID] [P?] [Story] Description\`

## Phase 1: Setup (Shared Infrastructure)

- [x] T001 Create the project
- [ ] T002 [P] [US1] Add \`lint\` config

\`\`\`bash
- [ ] T099 an example, not a task
\`\`\`
<!--
- [ ] T098 sample
-->
`;

describe("spec-kit reader", () => {
	it("claims feature task files and the pointer, not templates", () => {
		expect(specKitReader.matches("specs/001-a/tasks.md")).toBe(true);
		expect(specKitReader.matches("web/.specify/feature.json")).toBe(true);
		expect(specKitReader.matches(".specify/templates/specs/x/tasks.md")).toBe(
			false,
		);
		expect(specKitReader.matches(".kiro/specs/a/tasks.md")).toBe(false);
		expect(specKitReader.matches("docs/tasks.md")).toBe(false);
	});

	it("reads phases and tasks, and starts the next task of a partly ticked feature", () => {
		expect(lines(read({ "specs/001-albums/tasks.md": TASKS }))).toEqual([
			"in-progress 001 Photo Albums",
			"  in-progress 1 Setup (Shared Infrastructure)",
			"    completed T001 Create the project",
			"    in-progress T002 Add lint config",
		]);
	});

	it("follows feature.json when several features are partly ticked", () => {
		const nodes = read({
			".specify/feature.json": '{"feature_directory":"specs/002-b"}',
			"specs/001-a/tasks.md": TASKS,
			"specs/002-b/tasks.md": "# Tasks\n- [ ] T001 One\n",
			"specs/003-c/tasks.md": TASKS,
		});
		expect(nodes.map((n) => n.status)).toEqual([
			"in-progress",
			"in-progress",
			"in-progress",
		]);
		expect(nodes[0].children?.[0].children?.[1].status).toBe("pending");
		expect(nodes[1].title).toBe("b");
		// Nothing ticked yet: the feature is current, no task is claimed.
		expect(nodes[1].children?.[0].status).toBe("pending");
	});

	it("reads tasks written as headings", () => {
		const text =
			"## Phase 1: Fix\n### Task 1.1: Find it ✅\n### Task 1.2: Mend it\n**Status:** Completed\n";
		expect(lines(read({ "specs/005-x/tasks.md": text })).slice(1)).toEqual([
			"  completed 1 Fix",
			"    completed 1.1 Find it",
			"    completed 1.2 Mend it",
		]);
	});

	it("gives a file without tasks its own node, and groups nested projects", () => {
		const nodes = read({
			"web/specs/001-a/tasks.md": "**Status:** ✅ Completed\n",
		});
		expect(lines(nodes)).toEqual(["completed - web", "  completed 001 a"]);
	});
});

describe("spec-kit reader, other ways of writing a task", () => {
	const text =
		"## Phase 1: Setup\n\n- [x]Write the test\n- [ ]* 1.2 Add tests\n- [-] T014 ~~Add nightly release~~\n- [ ] T011 [US1] Run\n      `make check`\n";

	it("reads them all, whole", () => {
		expect(lines(read({ "specs/001-a/tasks.md": text })).join("\n")).toContain(
			"T011 Run make check",
		);
		const all = lines(read({ "specs/001-a/tasks.md": text })).join("\n");
		expect(all).toContain("Write the test");
		expect(all).toContain("1.2 Add tests");
		expect(all).toContain("cancelled T014 Add nightly release");
	});

	it("claims a .specify/specs folder", () => {
		expect(specKitReader.matches("apps/x/.specify/specs/001-a/tasks.md")).toBe(
			true,
		);
	});
});

describe("spec-kit titles without a task number", () => {
	it("keep the user's words", () => {
		const titles = [
			"S3 bucket setup",
			"2.0 migration guide",
			"Q3 planning",
			"ISO8601 dates",
		];
		const text = `## Phase 1: Setup\n\n${titles.map((t) => `- [ ] ${t}`).join("\n")}\n- [ ] T001 Numbered\n`;
		const phase = read({ "specs/001-a/tasks.md": text })[0].children?.[0];
		expect(phase?.children?.map((n) => n.title)).toEqual([
			...titles,
			"Numbered",
		]);
	});
});

describe("spec-kit code fences", () => {
	it("skips a task inside a four-backtick fence", () => {
		const text =
			"## Phase 1\n\n````md\n```\n- [ ] T009 example\n```\n````\n- [ ] T001 real\n";
		const all = lines(read({ "specs/001-a/tasks.md": text })).join("\n");
		expect(all).toContain("T001 real");
		expect(all).not.toContain("example");
	});
});

describe("spec-kit titles with file names in them", () => {
	it("keep their double underscores", () => {
		const text =
			"## Phase 1: Setup\n\n- [X] T001 Create the checkout package in src/checkout/__init__.py\n- [ ] T002 [P] Configure Jest in web/__tests__/setup.ts\n- [ ] T005 Add `__str__` and `__repr__` to the Money value object\n";
		const phase = read({ "specs/001-a/tasks.md": text })[0].children?.[0];
		expect(phase?.children?.map((n) => n.title)).toEqual([
			"Create the checkout package in src/checkout/__init__.py",
			"Configure Jest in web/__tests__/setup.ts",
			"Add __str__ and __repr__ to the Money value object",
		]);
	});
});
