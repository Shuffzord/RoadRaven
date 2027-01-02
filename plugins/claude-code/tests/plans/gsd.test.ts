import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

/** The trees of fixtures/gsd, and what the tool said of each: see its README. */
const FIXTURES = join(import.meta.dirname, "fixtures/gsd");

interface ToolPlan {
	objective: string | null;
	tasks: number;
	has_summary: boolean;
}
interface ToolPhase {
	name: string;
	status: keyof typeof OURS;
	plan_count: number;
	plans?: ToolPlan[];
}
interface Tool {
	phases: ToolPhase[];
	todos?: string[];
	seeds?: string[];
	workstreams: Record<string, Tool>;
	/** `verification status` of a phase folder, by the folder's name. */
	reports: Record<string, keyof typeof STANDS>;
}

function tree(name: string, but = ""): { nodes: PlanNode[]; tool: Tool } {
	// A tree's `.planning` folder is kept as `planning`: git ignores `.planning/`.
	const root = join(FIXTURES, name);
	const files = readdirSync(join(root, "planning"), {
		recursive: true,
		encoding: "utf8",
	})
		.map((path) => path.replaceAll("\\", "/"))
		.filter((path) => gsdReader.matches(`.planning/${path}`))
		.filter((path) => !(but && path.includes(but)))
		.map((path) => ({
			path: `.planning/${path}`,
			text: readFileSync(join(root, "planning", path), "utf8"),
		}));
	const tool = JSON.parse(readFileSync(join(root, "tool.json"), "utf8"));
	return { nodes: gsdReader.read(files).nodes, tool };
}

/** The bike-shop sample, which gsd-core 1.26.0 made: see the README beside it. */
function sample(extra: Record<string, string> = {}): PlanNode[] {
	const root = join(
		import.meta.dirname,
		"../../../../samples/fixtures/plans/gsd",
	);
	const files = [
		...readdirSync(root, { recursive: true, encoding: "utf8" })
			.map((path) => path.replaceAll("\\", "/"))
			.filter((path) => gsdReader.matches(path))
			.map((path) => ({ path, text: readFileSync(join(root, path), "utf8") })),
		...Object.entries(extra).map(([path, text]) => ({ path, text })),
	];
	return gsdReader.read(files).nodes;
}

/** The tool's word for a phase (`progress json`), and the reader's status. */
const OURS = {
	Complete: "complete",
	"Needs Review": "needs-review",
	Executed: "executed",
	"In Progress": "in-progress",
	Planned: "planned",
	Pending: "not-started",
};

/** The tool's word on a report, and the phase whose plans are all done. */
const STANDS = { passed: "complete", stale: "executed" };

const every = (nodes: PlanNode[]): PlanNode[] =>
	nodes.flatMap((n) => [n, ...every(n.children ?? [])]);

const called = (nodes: PlanNode[], title: string) =>
	nodes.find((n) => n.title === title)?.children ?? [];

/** The phases the tool lists: not the backlog, not a shipped milestone's. */
const phases = (nodes: PlanNode[]): PlanNode[] =>
	nodes.flatMap((n) => {
		if (n.type === "phase") return [n];
		const apart = n.title === "Backlog" || n.status === "shipped";
		return apart ? [] : phases(n.children ?? []);
	});

/** A plan as the tool's index has it: objective, tasks, whether it is done. */
const indexed = (plans: PlanNode[], want: ToolPlan[]) =>
	want
		.filter((plan) => plan.objective)
		.map((plan) => {
			const ours = plans.find((n) => n.title === plan.objective);
			return {
				objective: ours?.title,
				tasks: ours?.children?.length ?? 0,
				has_summary: ours?.status === "complete",
			};
		});

const ours = (nodes: PlanNode[], tool: Tool) =>
	phases(nodes).map((phase, i) => {
		const plans = phase.children ?? [];
		const want = tool.phases[i]?.plans;
		return {
			name: phase.title,
			status: phase.status,
			plan_count: plans.length,
			...(want ? { plans: indexed(plans, want) } : {}),
		};
	});

const theirs = (tool: Tool) =>
	tool.phases.map(({ name, status, plan_count, plans }) => ({
		name,
		status: OURS[status],
		plan_count,
		...(plans
			? {
					plans: plans
						.filter((plan) => plan.objective)
						.map(({ objective, tasks, has_summary }) => ({
							objective,
							tasks,
							has_summary,
						})),
				}
			: {}),
	}));

/** Phases, their order and status, their plans and tasks: as the tool has them. */
function expectSame(name: string, within?: string): void {
	const { nodes, tool } = tree(name);
	const scope = within ? called(nodes, within) : nodes;
	expect(ours(scope, tool)).toEqual(theirs(tool));
}

describe("gsd reader", () => {
	it("claims plan files but not templates", () => {
		expect(gsdReader.matches(".planning/phases/01-a/01-01-PLAN.md")).toBe(true);
		expect(gsdReader.matches("templates/.planning/ROADMAP.md")).toBe(false);
		expect(gsdReader.matches(".planning/PROJECT.md")).toBe(false);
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

	// The tool, on its own fixture with this heading: version v1.0, name Foundation.
	it("names a milestone by its version and its name", () => {
		const [milestone] = read({
			"ROADMAP.md": "## v1.0 — Foundation\n\n### Phase 1: Alpha",
		});
		expect(milestone.title).toBe("v1.0 Foundation");
	});
});

describe("gsd reader, against trees gsd-core 1.26.0 made", () => {
	it.each([
		"a1-core-sequential",
		"a3-core-states",
		"a7-core-custom-ids",
		"a8-core-milestone-prefixed",
		"a9-core-more",
		"l1-cc-sequential",
	])("shows the phases and plans the tool lists: %s", (name) => {
		expectSame(name);
	});

	it("keeps a shipped milestone's phases apart from the live ones", () => {
		expectSame("a2r-core-milestones-renumbered", "v1.1 Offline");
	});

	it("shows each workstream's plan under the workstream's name", () => {
		const { nodes, tool } = tree("a4-core-workstreams");
		expect(nodes.map((n) => n.title)).toEqual(Object.keys(tool.workstreams));
		for (const [workstream, said] of Object.entries(tool.workstreams)) {
			// Creating the first workstream moved the plan into `default`, away
			// from where its passed report says the files it covered are: the
			// tool calls that report stale and the phase Executed.
			expect(ours(called(nodes, workstream), said)).toEqual(theirs(said));
		}
	});

	// `milestone complete` and `workstream complete` move a phase folder and
	// leave its report naming the old one; the tool looks for the files where
	// they lie now. a2r is read without its roadmaps, which tick these phases.
	it.each([
		["a2r-core-milestones-renumbered", "ROADMAP.md"],
		["a10-core-workstream-archived", ""],
	])("goes by a report the tool archived with its phase: %s", (name, but) => {
		const { nodes, tool } = tree(name, but);
		const shown = every(nodes).filter((n) => n.type === "phase");
		const status = (folder: string) =>
			shown.find(
				(n) => n.title.toLowerCase() === folder.slice(3).replaceAll("-", " "),
			)?.status;
		expect(Object.keys(tool.reports).map(status)).toEqual(
			Object.values(tool.reports).map((said) => STANDS[said]),
		);
	});

	it.each([
		"a5-core-bracket",
		"a6b-core-project-code-long",
	])("shows the phase STATE.md says is being executed as in progress: %s", (name) => {
		const { nodes, tool } = tree(name);
		const want = theirs(tool);
		// The tool's `progress` goes by the files only and says Planned.
		expect(want[1].status).toBe("planned");
		want[1].status = "in-progress";
		const got = ours(nodes, tool);
		// The plan STATE.md points at is in progress, so the index's "not done" holds.
		expect(got).toEqual(want);
	});

	// `progress json` in the sample's folder: Complete, In Progress, Planned.
	it("shows the sample as the tool reports it", () => {
		expect(sample().map((n) => [n.title, n.status])).toEqual([
			["Catalogue", "complete"],
			["Checkout", "in-progress"],
			["Accounts", "planned"],
		]);
	});

	// The same folder with a third plan written into phase 1: the tool calls
	// the passed report stale and the phase In Progress, 2 of 3 plans done.
	it("does not go by a passed report that a later plan is missing from", () => {
		const added = ".planning/phases/01-catalogue/01-03-PLAN.md";
		const [catalogue] = sample({ [added]: "<objective>\nStock badges\n" });
		expect(catalogue.status).toBe("in-progress");
		expect(catalogue.children?.length).toBe(3);
	});

	// The previous release ticked phase 1 of this tree without a report. With
	// its folder deleted, the tool counts no completed phase and no plan for
	// it, and reports the tick as a conflict.
	it("does not go by a tick where the phase folder is gone", () => {
		const { nodes } = tree("l1-cc-sequential", "/01-trail-records/");
		const [phase] = nodes;
		expect([phase.title, phase.status]).toEqual([
			"Trail records",
			"not-started",
		]);
		expect(phase.children?.map((n) => n.status)).toEqual([
			"not-started",
			"not-started",
		]);
	});

	it("skips a superseded plan and counts `Plan: N` among the live ones", () => {
		const { nodes } = tree("a9-core-more");
		const plans = called(nodes, "Photo attachments");
		expect(plans.map((n) => [n.title, n.status])).toEqual([
			["Photo upload", "complete"],
			["Photo gallery on a hike", "in-progress"],
		]);
	});

	// The tool counts both files as plans and its index names the first.
	it("names a plan by its objective, whatever its file is called", () => {
		const { nodes } = tree("a9-core-more");
		const plans = called(nodes, "Share summary");
		expect(plans.map((n) => n.title)).toEqual([
			"Public hike page",
			"Share link",
		]);
	});

	it("keeps a blocked plan apart from a finished one", () => {
		const { nodes } = tree("a3-core-states");
		const mixed = called(nodes, "Mixed plans").map((n) => [n.title, n.status]);
		expect(mixed).toEqual([
			["Done plan", "complete"],
			["Blocked plan", "blocked"],
			["Halted plan", "complete"],
			["Open plan", "planned"],
			["Named file plan", "planned"],
		]);
	});

	it("lists pending todos and seeds as the tool titles them", () => {
		for (const name of ["a1-core-sequential", "l1-cc-sequential"]) {
			const { nodes, tool } = tree(name);
			const titles = (group: string) =>
				called(nodes, group).map((n) => n.title);
			expect(titles("Todos")).toEqual(tool.todos);
			expect(titles("Seeds")).toEqual(tool.seeds);
			expect(called(nodes, "Seeds")[0].status).toBe("dormant");
		}
	});

	it("keeps the backlog out of the phases", () => {
		const { nodes } = tree("a1-core-sequential");
		const backlog = called(nodes, "Backlog").map((n) => n.title);
		expect(backlog).toEqual(["Export hikes as GPX"]);
	});

	it("names a quick task as the tool's STATE.md row does", () => {
		const { nodes } = tree("a1-core-sequential");
		const quick = called(nodes, "Quick tasks").map((n) => [n.title, n.status]);
		expect(quick).toEqual([
			["Fix typo in footer", "complete"],
			["Bump the map tile cache", "planned"],
		]);
	});
});
