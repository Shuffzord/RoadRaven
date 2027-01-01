import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildRoadmap, type PlanRoadmapNode } from "../../src/plans/build";
import { findPlanFiles, readPlanFiles } from "../../src/plans/files";
import { readers } from "../../src/plans/readers/index";
import { specKitReader } from "../../src/plans/readers/spec-kit";
import type { PlanFile, PlanNode } from "../../src/plans/types";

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

/**
 * Trees made with specify-cli 1.5.1 (tag v1.5.1, commit 76b80b5f): see
 * fixtures/spec-kit/README.md. Each `truth.txt` is what the tool says of its
 * tree; the pointers are the bytes the tool's own scripts wrote.
 */
const FIXTURES = fileURLToPath(new URL("fixtures/spec-kit", import.meta.url));

function tree(name: string, pointers: Record<string, string>): PlanFile[] {
	const root = `${FIXTURES}/${name}`;
	return [
		...readPlanFiles(root, findPlanFiles(root, readers)),
		...Object.entries(pointers).map(([path, text]) => ({ path, text })),
	];
}

const built = (files: PlanFile[], root?: string) =>
	buildRoadmap("t", readers, files, null, root).roadmap.nodes[0].children ?? [];

const taskLine = (node: PlanRoadmapNode, phase?: string) =>
	`${node.metadata?.source} ${node.metadata?.key} ${node.status} | ${phase} | ${node.notes ?? node.title}`;

/** Every task under a group, as "<file> <id> <status> | <phase> | <words>". */
function shown(group?: PlanRoadmapNode): string[] {
	// `phase`: the heading right under the feature that a node is in.
	const walk = (node: PlanRoadmapNode, phase?: string): string[] => {
		const children = node.children ?? [];
		if (node.type === "step" && children.length === 0)
			return [taskLine(node, phase)];
		const isFeature = node.metadata?.stableKey?.startsWith("feature:");
		return children.flatMap((c) => walk(c, isFeature ? c.title : phase));
	};
	return group ? walk(group) : [];
}

const fileOf = (line: string) => line.slice(0, line.indexOf(" "));
/** Features in path order, the tasks of each as they were. */
const byFile = (all: string[]) =>
	[...all].sort((a, b) => fileOf(a).localeCompare(fileOf(b)));

const TASK =
	/^ {2}(done|pending)\s+(\S+)\s+\| phase: (.*?) \| sub: .*? \| (.*)$/;

/**
 * The same lines from the tool's side. "In progress" is RoadRaven's own mark:
 * spec-kit has no such state, so the tasks that carry it are named here.
 */
function told(name: string, inProgress: string[] = []): string[] {
	const out: string[] = [];
	let file = "";
	const truth = readFileSync(`${FIXTURES}/${name}/truth.txt`, "utf-8");
	for (const line of truth.split("\n")) {
		file = /^FEATURE (\S+)/.exec(line)?.[1] ?? file;
		const task = TASK.exec(line);
		if (!task) continue;
		const [, state, id, heading, words] = task;
		const ticked = state === "done" ? "completed" : "pending";
		const status = inProgress.includes(`${file} ${id}`)
			? "in-progress"
			: ticked;
		const phase = heading
			.replace(/^Phase \S+:\s*/, "")
			.replace(/\s*\(Priority:.*$/, "");
		const title = words.replace(/^(\[(P|US\d+)\]\s*)+/, "").replace(/`/g, "");
		out.push(`${file}/tasks.md ${id} ${status} | ${phase} | ${title}`);
	}
	return byFile(out);
}

const specKit = (nodes: PlanRoadmapNode[]) =>
	nodes.find((n) => n.title === "Spec Kit");

describe("spec-kit reader, on trees specify-cli 1.5.1 made", () => {
	it("shows the tasks of the default layout as the tool has them", () => {
		const nodes = built(
			tree("a-bash", {
				".specify/feature.json": '{"feature_directory":"specs/002-checkout"}\n',
			}),
		);
		expect(shown(specKit(nodes))).toEqual(
			told("a-bash", ["specs/002-checkout T004"]),
		);
		expect(nodes.map((n) => n.title)).toEqual(["Spec Kit"]);
		// The tool's FEATURE_NUM of a --timestamp folder (create-new-feature.sh:358).
		expect(specKit(nodes)?.children?.map((f) => f.metadata?.key)).toEqual([
			"001",
			"002",
			"007",
			"20270101-164452",
		]);
	});

	it("reads the feature folder the pointer names, outside specs/ too", () => {
		const nodes = built(
			tree("a-py-custom", {
				".specify/feature.json":
					'{"feature_directory":"docs/features/gift-cards"}\n',
			}),
		);
		// No task of specs/store-locator: the pointer does not name it.
		expect(shown(specKit(nodes))).toEqual(
			told("a-py-custom", ["docs/features/gift-cards T004"]),
		);
		expect(nodes.map((n) => n.title)).toEqual(["Spec Kit"]);
		expect(specKit(nodes)?.children?.map((f) => f.title)).toEqual([
			"Gift cards",
			"Loyalty points",
			"Invoices",
			"Store locator",
		]);
	});

	it("leaves a folder outside specs/ to the checklists without a pointer", () => {
		const nodes = built(tree("a-py-custom", {}));
		expect(nodes.map((n) => n.title)).toEqual(["Spec Kit", "Checklists"]);
		expect(nodes[1].children?.map((n) => n.title)).toEqual([
			"docs/features/gift-cards/tasks.md",
		]);
	});

	it("keeps two projects of one repository apart", () => {
		const nodes = built(
			tree("a-monorepo", {
				"apps/api/.specify/feature.json":
					'{"feature_directory":"specs/001-stock-endpoint"}\n',
				"apps/web/.specify/feature.json":
					'{"feature_directory":"specs/002-search-box"}\n',
			}),
		);
		expect(shown(specKit(nodes))).toEqual(
			told("a-monorepo", ["apps/api/specs/001-stock-endpoint T002"]),
		);
		expect(specKit(nodes)?.children?.map((p) => p.title)).toEqual([
			"apps/api",
			"apps/web",
		]);
	});

	it("reads the marks the tool writes, and keeps a feature's plan.md out", () => {
		const nodes = built(
			tree("edge-states", {
				".specify/feature.json": '{"feature_directory":"specs/001-states"}\n',
			}),
		);
		const ours = shown(specKit(nodes));
		// T004-T007 carry marks spec-kit never writes: not in its truth.
		expect(ours.filter((line) => !/ T00[4-7] /.test(line))).toEqual(
			told("edge-states", ["specs/001-states T001"]),
		);
		// plan.md is a design document, whatever boxes it holds.
		expect(nodes.map((n) => n.title)).toEqual(["Spec Kit"]);
	});
});

/**
 * samples/fixtures/plans/spec-kit: `specify init` and `create-new-feature.sh`,
 * `setup-plan.sh` of specify-cli 1.5.1 made the folders and the pointer; the
 * spec, plan and task files are filled in by hand after its templates, as its
 * agent commands would. Its `check-prerequisites.sh --require-tasks` and
 * `setup-tasks.sh` accept all three features.
 */
describe("spec-kit reader, on the sample", () => {
	const root = fileURLToPath(
		new URL("../../../../samples/fixtures/plans/spec-kit", import.meta.url),
	);
	const nodes = built(readPlanFiles(root, findPlanFiles(root, readers)));

	it("shows the three features, and nothing of their plan.md", () => {
		expect(nodes.map((n) => n.title)).toEqual(["Spec Kit"]);
		expect(
			specKit(nodes)?.children?.map((f) => `${f.status} ${f.title}`),
		).toEqual([
			"completed Bike catalogue",
			"in-progress Checkout",
			"pending Customer accounts",
		]);
	});

	it("starts the next task of the feature the pointer names", () => {
		const tasks = shown(specKit(nodes));
		expect(tasks).toHaveLength(19);
		expect(
			tasks.filter((line) => !/ (completed|pending) \|/.test(line)),
		).toEqual([
			"specs/002-checkout/tasks.md T005 in-progress | User Story 2 - Pay by card | Take card payments in src/services/payment.ts",
		]);
	});
});

describe("spec-kit reader, the current feature", () => {
	// trees/edge-pointer-base of the verification: two features, each 1 of 3 ticked.
	const tasks = (name: string) =>
		`# Tasks: ${name}\n\n## Phase 1: Setup (Shared Infrastructure)\n\n- [X] T001 Create the module in src/${name}/index.ts\n- [ ] T002 [P] Add the fixtures in tests/${name}/fixtures.ts\n\n## Phase 2: User Story 1 - ${name} (Priority: P1) \u{1F3AF} MVP\n\n- [ ] T003 [US1] Implement the handler in src/${name}/handler.ts\n`;
	const base = {
		"specs/001-alpha/tasks.md": tasks("alpha"),
		"specs/002-v\u00e9lo/tasks.md": tasks("velo"),
	};
	const ROOT = "/work/shop";
	const started = (pointer?: string) =>
		shown(
			specKit(
				built(
					Object.entries({
						...base,
						...(pointer === undefined
							? {}
							: { ".specify/feature.json": pointer }),
					}).map(([path, text]) => ({ path, text })),
					ROOT,
				),
			),
		)
			.filter((line) => line.includes(" in-progress "))
			.map((line) => line.split(" | ")[0]);
	const velo = ["specs/002-v\u00e9lo/tasks.md T002 in-progress"];

	// truth/edge-pointer-variants.txt: the tool resolves each to specs/002-vélo.
	it.each([
		["as the scripts write it", '{"feature_directory":"specs/002-v\u00e9lo"}'],
		["escaped", '{"feature_directory":"specs/002-v\\u00e9lo"}'],
		["spaced", '{ "feature_directory": "specs/002-v\u00e9lo" }'],
		["absolute", `{"feature_directory":"${ROOT}/specs/002-v\u00e9lo"}`],
		["with ./", '{"feature_directory":"./specs/002-v\u00e9lo"}'],
		["with a trailing /", '{"feature_directory":"specs/002-v\u00e9lo/"}'],
		[
			"with other keys",
			'{"other":1,"feature_directory":"specs/002-v\u00e9lo"}',
		],
		["pretty-printed", '{\n  "feature_directory": "specs/002-v\u00e9lo"\n}\n'],
		// Not the tool's reading on Linux; what PowerShell writes on Windows.
		["with a backslash", '{"feature_directory":"specs\\\\002-v\u00e9lo"}'],
	])("follows a pointer %s", (_, pointer) => {
		expect(started(pointer)).toEqual(velo);
	});

	it("marks no task without a pointer when two features are partly ticked", () => {
		expect(started()).toEqual([]);
	});

	it("does not follow a pointer out of the folder it reads", () => {
		expect(
			started('{"feature_directory":"/work/other/specs/002-v\u00e9lo"}'),
		).toEqual([]);
		expect(
			started('{"feature_directory":"../other/specs/002-v\u00e9lo"}'),
		).toEqual([]);
	});

	// trees/edge-current-without-tasks: the tool's current feature has spec.md only.
	it("never marks a feature the pointer does not name", () => {
		const nodes = read({
			".specify/feature.json": '{"feature_directory":"specs/002-beta"}\n',
			"specs/001-alpha/tasks.md": tasks("alpha"),
		});
		expect(lines(nodes)).toEqual([
			"in-progress 001 alpha",
			"  in-progress 1 Setup (Shared Infrastructure)",
			"    completed T001 Create the module in src/alpha/index.ts",
			"    pending T002 Add the fixtures in tests/alpha/fixtures.ts",
			"  pending 2 User Story 1 - alpha",
			"    pending T003 Implement the handler in src/alpha/handler.ts",
		]);
	});

	it("takes the pointed folder's task list and plan, and no other file", () => {
		const files = {
			".specify/feature.json": '{"feature_directory":"features/gift-cards"}',
			"PLAN.md": "- [ ] ours\n",
			"features/gift-cards/plan.md": "- [ ] a gate\n",
			"features/gift-cards/tasks.md": tasks("gifts"),
			"features/other/tasks.md": "- [ ] theirs\n",
			// A feature at the plan stage: no task list yet.
			"specs/003-later/plan.md": "- [ ] a gate\n",
		};
		const nodes = built(
			Object.entries(files).map(([path, text]) => ({ path, text })),
		);
		expect(nodes.map((n) => n.children?.map((c) => c.title))).toEqual([
			["gifts"],
			["PLAN.md", "features/other/tasks.md"],
		]);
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
