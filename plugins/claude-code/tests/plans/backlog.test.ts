import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildRoadmap } from "../../src/plans/build";
import { findPlanFiles, readPlanFiles } from "../../src/plans/files";
import { backlogReader } from "../../src/plans/readers/backlog";
import type { PlanFile, PlanNode } from "../../src/plans/types";

/**
 * The trees under fixtures/backlog were written by the `backlog` command of
 * Backlog.md 2.1.1; fixtures/backlog/README.md says how, and which of them
 * were then edited by hand to probe one thing each. What is expected here is
 * what that command itself lists for each tree, quoted in the README.
 */
const FIXTURES = join(
	dirname(fileURLToPath(import.meta.url)),
	"fixtures/backlog",
);

function tree(name: string): PlanFile[] {
	const root = join(FIXTURES, name);
	return readPlanFiles(root, findPlanFiles(root, [backlogReader]));
}

const file = (path: string, lines: string[]) => ({
	path,
	text: lines.join("\n"),
});
const task = (path: string, front: string[], body: string[] = []) =>
	file(path, ["---", ...front, "---", "", ...body]);

/** The cards as indented lines, "title [status]". */
const outline = (nodes: PlanNode[], depth = 0): string[] =>
	nodes.flatMap((n) => [
		`${"  ".repeat(depth)}${n.title} [${n.status}]`,
		...outline(n.children ?? [], depth + 1),
	]);

const find = (nodes: PlanNode[], title: string): PlanNode | undefined =>
	nodes
		.flatMap((n) => [n, find(n.children ?? [], title)])
		.find((n) => n?.title === title);

/** A line of an outline, one level up. */
const indentLess = (line: string) => line.slice(2);

const steps = (nodes: PlanNode[], title: string) =>
	(find(nodes, title)?.children ?? [])
		.filter((c) => c.type === "step")
		.map((c) => `${c.title} [${c.status}]`);

describe("Backlog.md reader", () => {
	it("claims the tool's folders and configs, not templates or archived drafts", () => {
		const claimed = [
			"backlog/config.yml",
			"apps/trail/backlog.config.yml",
			// Not shown, but kept from the readers that come after.
			".backlog/tasks/note.md",
			"work/tasks/task-1 - A.md",
			"backlog/archive/tasks/task-9 - Fax-orders.md",
			"backlog/archive/milestones/m-0 - Old.md",
		];
		const ignored = [
			"backlog/archive/drafts/draft-1 - A.md",
			"templates/backlog/tasks/task-1 - A.md",
			"docs/tasks/setup.md",
			"backlog/milestones/readme.md",
		];
		expect(claimed.filter(backlogReader.matches)).toEqual(claimed);
		expect(ignored.filter(backlogReader.matches)).toEqual([]);
	});

	it("shows a plan the tool wrote as the tool lists it", () => {
		const result = backlogReader.read(tree("a1-default"));
		expect(result.problems).toEqual([]);
		// Order: `task list -m m-1` has Customer accounts (ordinal 500) before
		// Stock warnings (1000); `task 2` lists its subtasks 2.1, 2.2.
		// Archived: TASK-9, TASK-10 and the milestone "Old idea" are not listed.
		expect(outline(result.nodes)).toEqual([
			"Spring launch [In Progress]",
			"  Card payments [To Do]",
			"  Bike listing page [Done]",
			"    Bikes are listed [Done]",
			"    Each bike shows a price [Done]",
			"  Old landing page [Done]",
			"    Page is live [To Do]",
			"Summer [In Progress]",
			"  Customer accounts [To Do]",
			"  Stock warnings [To Do]",
			"  Basket [In Progress]",
			"    A bike can be added [Done]",
			"    The total updates [To Do]",
			"    A bike can be removed [Done]",
			"    Basket badge in the header [To Do]",
			"      Badge shows the count [To Do]",
			"      Badge animation [To Do]",
			"    Empty basket message [In Progress]",
			"  Bell stock [Done]",
			"    unchecked left [To Do]",
			"Gift vouchers [To Do]",
			"Wish list: save for later [To Do]",
			"Loyalty points [To Do]",
			"Drafts [To Do]",
			"  Repair bookings [Draft]",
			"  Newsletter [Draft]",
			"  Phone orders [To Do]",
		]);
	});

	it("takes the last status of the config as the finished one, whatever its name", () => {
		// statuses: ["Backlog", "Doing", "In Review", "Done", "Verified"]
		const result = backlogReader.read(tree("a2-custom"));
		expect(result.statuses.map((s) => [s.id, s.category])).toEqual([
			["Backlog", "open"],
			["Doing", "active"],
			["In Review", "active"],
			["Done", "active"],
			["Verified", "done"],
			["Draft", "open"],
		]);
		// `milestone list --show-completed`: "m-0: Trail map v1 (1/5 done)",
		// "Completed milestones (1): m-1: Race weekend (1/1 done)".
		expect(outline(result.nodes)).toEqual([
			"Trail map v1 [Doing]",
			"  Order posts [Backlog]",
			"  Signpost design [Doing]",
			"    North gate sign [Done]",
			"    South gate sign [Backlog]",
			"  Print test sheet [In Review]",
			"  Draw the map [Done]",
			"    Contours shown [Verified]",
			"    Legend present [Backlog]",
			"  Survey the north loop [Verified]",
			"    GPS track recorded [Backlog]",
			"Race weekend [Verified]",
			"  Marshal rota [Verified]",
			"  Timing chips [Verified]",
			// Archived, and still named by two tasks.
			"Parked [Doing]",
			"  Parked thing [Backlog]",
			"  Parked done thing [Verified]",
			"A very long title that goes on and on well past eighty characters so the YAML writer has to decide whether to fold it or not: yes [Backlog]",
			'Fix #12: the "quoted" thing & more [Backlog]',
			"Loose task without milestone [Doing]",
			"Drafts [Backlog]",
			"  Night ride idea [Draft]",
		]);
	});

	it("reads a root config below the scanned folder", () => {
		const top = tree("a2-custom");
		const nested = top.map((f) => ({ ...f, path: `apps/trail/${f.path}` }));
		const result = backlogReader.read(nested);
		expect(outline(result.nodes)).toEqual(
			outline(backlogReader.read(top).nodes),
		);
		expect(result.statuses).toEqual(backlogReader.read(top).statuses);
	});

	it("links parents and milestones as the tool does, and leaves out files it does not list", () => {
		// Hand edits on a tree the tool wrote; see the README for each.
		const result = backlogReader.read(tree("e1-edges"));
		// `task list -p task-1`: TASK-1.1, TASK-3 (parent "1"), TASK-4
		// ("task-1"), TASK-5 ("TASK-01"). `milestone list`: "m-1: Beta (0/3
		// done)" with TASK-1.1 (its own milestone), TASK-7 ("1"), TASK-8
		// ("M-01"); "Gamma" names no milestone file.
		// `task list`: the sections To Do, In Progress, Done, Blocked, No Status.
		// Not listed: notes.md, "retro - 2027.md", archive/tasks/task-17.
		expect(outline(result.nodes.map((n) => ({ ...n, notes: "" })))).toEqual([
			"Alpha [In Progress]",
			"  Probe 6 [To Do]",
			"  Parent one [In Progress]",
			"    Probe 3 [To Do]",
			"    Probe 4 [To Do]",
			"    Probe 5 [To Do]",
			"Beta [To Do]",
			"  Child made by CLI [To Do]",
			"  Probe 7 [To Do]",
			"  Probe 8 [To Do]",
			"Gamma [To Do]",
			"  Probe 9 [To Do]",
			"Probe 2 [To Do]",
			"Probe 13 [To Do]",
			"  marker first [To Do]",
			"  marker second [Done]",
			"Probe 14 [To Do]",
			"  legacy open [To Do]",
			"  legacy ticked [Done]",
			"Probe 15 [To Do]",
			"  numbered ticked [Done]",
			"  unnumbered ticked inside markers [Done]",
			"Probe 16 [To Do]",
			"Probe 10 [Done]",
			"Probe 11 [Blocked]",
			"Probe 12 [No Status]",
		]);
		// The subtask that sits in its own milestone still names its parent.
		expect(find(result.nodes, "Child made by CLI")?.notes).toBe(
			"Parent: TASK-1 - Parent one",
		);
	});

	it("shows nothing for stray files in the drafts, milestones and completed folders", () => {
		const plain = backlogReader.read(tree("a1-default"));
		const strays = backlogReader.read([
			...tree("a1-default"),
			// Hand-made: none is in `draft list`, `milestone list` or `task list --completed`.
			file("backlog/drafts/ideas.md", ["# Ideas parking lot"]),
			file("backlog/milestones/calendar.md", ["# Release calendar"]),
			task("backlog/completed/old-notes.md", [
				"title: Old notes",
				"status: Done",
			]),
		]);
		expect(outline(strays.nodes)).toEqual(outline(plain.nodes));
	});

	it("reads only task files with the project's prefix, and no document", () => {
		// task_prefix: "back". `task list` has no TASK-5; `doc list` has doc-1.
		const result = backlogReader.read(tree("e4-odd-files"));
		const titles = outline(result.nodes).map((line) => line.trim());
		expect(titles).toContain("Real one [In Progress]");
		expect(titles).toContain("Real child [To Do]");
		expect(titles.join()).not.toMatch(/Old prefix file|Old style doc name/);
		// One backlog: the document's folder is not a second one.
		expect(result.nodes.some((n) => n.stableKey?.startsWith("root:"))).toBe(
			false,
		);
		expect(result.problems.map((p) => p.path)).toEqual([
			"backlog/tasks/back-32 - Broken.md",
		]);
	});

	it("reads the criteria the tool reads", () => {
		const { nodes } = backlogReader.read(tree("e6-criteria"));
		// `task list`: "TASK-1 (ac: 1/3)": its description names the markers.
		expect(steps(nodes, "Marker named in prose")).toEqual([
			"First criterion [To Do]",
			"Second criterion [Done]",
			"Third criterion [To Do]",
		]);
		// No "ac:" for TASK-2: the block is inside the description's block.
		expect(steps(nodes, "Block inside the description")).toEqual([]);
		// "TASK-3 (ac: 1/2)": indented, "[X]" and "*" items are not criteria.
		expect(steps(nodes, "Indented and odd items")).toEqual([
			"plain open [To Do]",
			"plain ticked [Done]",
		]);
		// "TASK-4 (ac: 1/3)": a criterion is one line.
		expect(steps(nodes, "Second line and no number")).toEqual([
			"Only this line [To Do]",
			"no number inside the markers [Done]",
			"Numbered second [To Do]",
		]);
		// `task list --completed`: "No Status: TASK-5".
		expect(find(nodes, "Finished then status removed")?.status).toBe(
			"No Status",
		);
	});

	it("shows a workspace's projects in its order, and linked milestones under the workspace's", () => {
		const result = backlogReader.read(tree("a3-workspace"));
		// `workspace list`: ".", web, api. `milestone list`: "[.] m-0: Launch"
		// with "[web] m-0: Launch" and "[api] m-0: Launch" under it.
		expect(outline(result.nodes)).toEqual([
			"a3-workspace [In Progress]",
			"  Launch [In Progress]",
			"    [web] Launch [In Progress]",
			"      Checkout form [To Do]",
			"      Home page [In Progress]",
			"        Hero renders [To Do]",
			"        Hero image [To Do]",
			"    [api] Launch [Done]",
			"      Orders endpoint [Done]",
			"  Workspace level task [To Do]",
			"Api [In Progress]",
			"  Auth tokens [In Progress]",
			"  Drafts [To Do]",
			"    Rate limits [Draft]",
		]);
	});

	it("links a parent written as a bare number in a project with its own prefix", () => {
		// Hand-made after the tool's own plan, where `task list -p back-345
		// --completed` lists BACK-345.10, whose file says parent_task_id: '345'.
		// A parent with the prefix of before the rename is not linked there.
		const result = backlogReader.read([
			file("backlog/config.yml", ['task_prefix: "back"']),
			task("backlog/completed/back-345 - P.md", [
				"id: BACK-345",
				"title: Parent",
				"status: Done",
			]),
			task("backlog/completed/back-345.10 - C.md", [
				"id: BACK-345.10",
				"title: Linked",
				"status: Done",
				"parent_task_id: '345'",
			]),
			task("backlog/completed/back-345.01 - D.md", [
				"id: BACK-345.01",
				"title: Old prefix",
				"status: Done",
				"parent_task_id: task-345",
			]),
		]);
		expect(outline(result.nodes)).toEqual([
			"Parent [Done]",
			"  Linked [Done]",
			"Old prefix [Done]",
		]);
	});

	it("reads a folded title and a status in another letter case", () => {
		const result = backlogReader.read([
			file("backlog/config.yml", ['statuses: ["Todo", "Doing", "Shipped"]']),
			task("backlog/tasks/task-1 - A.md", [
				"id: TASK-1",
				"title: >-",
				"  A long",
				"  title",
				"status: doing",
			]),
		]);
		expect(result.nodes).toMatchObject([
			{ title: "A long title", status: "Doing", stableKey: "TASK-1" },
		]);
	});

	describe("two projects that use one status word differently", () => {
		// Hand-made. The tool's rule holds for each project by itself: the last
		// entry of its own `statuses` is the finished one
		// (src/utils/terminal-status.ts:35-45).
		const project = (dir: string, name: string, statuses: string) => [
			file(`${dir}/backlog/config.yml`, [
				`project_name: "${name}"`,
				`statuses: ${statuses}`,
			]),
			file(`${dir}/backlog/milestones/m-0 - launch.md`, [
				"---",
				"id: m-0",
				'title: "Launch"',
				`creation_key: "${dir}-key"`,
				"---",
			]),
			task(`${dir}/backlog/tasks/task-1 - T.md`, [
				"id: TASK-1",
				`title: ${name} task`,
				"status: Done",
				"milestone: m-0",
			]),
		];
		/** "Done" is in progress here. */
		const early = (dir: string) =>
			project(dir, "Early", '["To Do", "Done", "Verified"]');
		/** "Done" is finished here. */
		const plain = (dir: string) =>
			project(dir, "Plain", '["To Do", "In Progress", "Done"]');

		/** The cards as written, each with its status as shown and what it counts as. */
		const written = (files: PlanFile[]) => {
			const { roadmap } = buildRoadmap("t", [backlogReader], files);
			const of = new Map(roadmap.statusConfig.map((s) => [s.id, s]));
			type Written = (typeof roadmap.nodes)[number];
			const lines = (nodes: Written[], depth = 0): string[] =>
				nodes.flatMap((n) => {
					const status = of.get(n.status);
					return [
						`${"  ".repeat(depth)}${n.title}: ${status?.label} (${status?.category})`,
						...lines(n.children ?? [], depth + 1),
					];
				});
			// Below the root and the group of the format.
			return lines(roadmap.nodes[0].children?.[0].children ?? []);
		};

		const EARLY = [
			"Early: Done (active)",
			"  Launch: Done (active)",
			"    Early task: Done (active)",
		];
		const PLAIN = [
			"Plain: Done (done)",
			"  Launch: Done (done)",
			"    Plain task: Done (done)",
		];

		it("shows a project alone as before, under the status's own name", () => {
			expect(written(plain("z"))).toEqual(PLAIN.slice(1).map(indentLess));
			const { statuses } = backlogReader.read(plain("z"));
			expect(statuses.map((s) => s.id)).toEqual([
				"To Do",
				"In Progress",
				"Done",
			]);
		});

		it("keeps each project's meaning, whichever is read first", () => {
			expect(written([...early("a"), ...plain("z")])).toEqual([
				...EARLY,
				...PLAIN,
			]);
			expect(written([...plain("a"), ...early("z")])).toEqual([
				...PLAIN,
				...EARLY,
			]);
		});

		it("keeps each project's meaning under a workspace's milestone", () => {
			const workspace = [
				file("backlog/config.yml", [
					'project_name: "Shop"',
					"projects:",
					'  - "./a"',
					'  - "./z"',
				]),
				file("backlog/milestones/m-0 - launch.md", [
					"---",
					"id: m-0",
					'title: "Launch"',
					"project_milestones:",
					"  - a::m-0#a-key",
					"  - z::m-0#z-key",
					"---",
				]),
			];
			// The workspace's own statuses are the default ones: its milestone
			// holds a task in progress and a finished one.
			expect(written([...workspace, ...early("a"), ...plain("z")])).toEqual([
				"Launch: In Progress (active)",
				"  [a] Launch: Done (active)",
				"    Early task: Done (active)",
				"  [z] Launch: Done (done)",
				"    Plain task: Done (done)",
			]);
		});
	});

	it("follows a chain of 2,000 parents, and a ring of them", () => {
		// Hand-made: each task names the next as its parent. The work per task
		// must not grow with the chain above it.
		const count = 2000;
		const chain = (last: string) => [
			file("backlog/config.yml", ['project_name: "Deep"']),
			...Array.from({ length: count }, (_, i) =>
				task(`backlog/tasks/task-${i + 1} - T.md`, [
					`id: TASK-${i + 1}`,
					`title: T${i + 1}`,
					"status: To Do",
					i + 1 < count ? `parent_task_id: task-${i + 2}` : last,
				]),
			),
		];
		// The last task names a milestone: the whole chain hangs in it.
		const deep = backlogReader.read(chain("milestone: Big"));
		expect(deep.nodes.map((n) => n.title)).toEqual(["Big"]);
		const titles: string[] = [];
		for (let at = deep.nodes[0].children?.[0]; at; at = at.children?.[0])
			titles.push(at.title);
		expect(titles).toEqual(
			Array.from({ length: count }, (_, i) => `T${count - i}`),
		);
		// The last task names the first: no task is lost or shown twice. That a
		// ring stays at the top is this reader's own rule.
		const ring = backlogReader.read(chain("parent_task_id: task-1"));
		expect(new Set(ring.nodes.map((n) => n.title)).size).toBe(count);
		expect(ring.nodes).toHaveLength(count);
	});

	it("keeps a task's node when it moves to completed/", () => {
		const front = ["id: TASK-4", "title: Move me", "status: Done"];
		const before = buildRoadmap(
			"t",
			[backlogReader],
			[task("backlog/tasks/task-4 - M.md", front)],
		);
		const after = buildRoadmap(
			"t",
			[backlogReader],
			[task("backlog/completed/task-4 - M.md", front)],
			before.roadmap,
		);
		// Same nodes and ids; only the file to edit has moved.
		const moved = JSON.stringify(after.roadmap).replaceAll(
			"backlog/completed/",
			"backlog/tasks/",
		);
		expect(moved).toBe(JSON.stringify(before.roadmap));
	});
});
