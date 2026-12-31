/** After a restart, an unreadable file is read as it was, and everything else afresh. */
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanRoadmapNode } from "../../src/plans/build";
import { readers } from "../../src/plans/readers/index";
import { createPlanSync } from "../../src/plans/watch";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "carry-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (path: string, text: string) => {
	mkdirSync(dirname(join(dir, path)), { recursive: true });
	writeFileSync(join(dir, path), text);
};
/** The same text grown past the size cap. */
const grow = (path: string, text: string) =>
	put(path, `${text}\n${"x".repeat(2_600_000)}`);

interface Found {
	id: string;
	status: string;
	under: string;
}

/** A cold run of the command, then every node by title. */
function run(): Map<string, Found[]> {
	createPlanSync(dir, readers).sync();
	const view = JSON.parse(
		readFileSync(join(dir, ".roadraven", "plans.roadmap.json"), "utf-8"),
	);
	const found = new Map<string, Found[]>();
	const walk = (nodes: PlanRoadmapNode[], under: string) => {
		for (const n of nodes) {
			found.set(n.title, [
				...(found.get(n.title) ?? []),
				{ id: n.id, status: n.status, under },
			]);
			walk(n.children ?? [], n.title);
		}
	};
	walk(view.nodes, "");
	return found;
}

describe("Backlog.md parents, subtasks and milestones", () => {
	const PARENT = "backlog/tasks/task-1 - Parent.md";
	const CHILD = "backlog/tasks/task-1.1 - Child.md";
	const task = (id: string, title: string, status: string, more = "") =>
		`---\nid: ${id}\ntitle: ${title}\nstatus: ${status}\n${more}---\n`;
	const parent = task("TASK-1", "Parent", "To Do");
	const child = (status: string) =>
		task("TASK-1.1", "Child", status, "parent_task_id: TASK-1\n");

	it("updates a readable subtask of an oversized parent, then drops it", () => {
		put(PARENT, parent);
		put(CHILD, child("To Do"));
		const [first] = run().get("Child") ?? [];
		grow(PARENT, parent);
		put(CHILD, child("Done"));
		expect(run().get("Child")).toEqual([
			{ id: first.id, status: "Done", under: "Parent" },
		]);
		rmSync(join(dir, CHILD));
		const after = run();
		expect(after.get("Child")).toBeUndefined();
		expect(after.get("Parent")).toHaveLength(1);
	});

	it("keeps an oversized subtask under its readable parent", () => {
		put(PARENT, parent);
		put(CHILD, child("To Do"));
		const before = run().get("Child");
		grow(CHILD, child("To Do"));
		expect(run().get("Child")).toEqual(before);
	});

	it("keeps an oversized milestone's name over its readable tasks", () => {
		const milestone = "backlog/milestones/m-1 - Launch.md";
		const text = "---\nid: m-1\ntitle: Launch week\n---\n";
		put(milestone, text);
		put(PARENT, task("TASK-1", "Parent", "To Do", "milestone: m-1\n"));
		const before = run();
		grow(milestone, text);
		put(PARENT, task("TASK-1", "Parent", "Done", "milestone: m-1\n"));
		const after = run();
		expect(after.get("Launch week")?.[0].id).toBe(
			before.get("Launch week")?.[0].id,
		);
		expect(after.get("Parent")).toEqual([
			{ ...before.get("Parent")?.[0], status: "Done" },
		]);
	});
});

describe("GSD roadmap and phase plans", () => {
	const ROADMAP = ".planning/ROADMAP.md";
	const PLAN = ".planning/phases/01-base/01-01-PLAN.md";
	const roadmap =
		"# Roadmap\n\n## Phase Details\n\n### Phase 1: Base\nPlans:\n- [ ] 01-01-PLAN.md — scaffold\n";
	const plan = "# Plan\n<task>\n<name>Write parser</name>\n</task>\n";

	it("keeps an oversized plan file's tasks, once", () => {
		put(ROADMAP, roadmap);
		put(PLAN, plan);
		const before = run();
		grow(PLAN, plan);
		const after = run();
		expect(after.get("Write parser")).toEqual(before.get("Write parser"));
		expect(after.get("scaffold")).toEqual(before.get("scaffold"));
	});

	it("keeps an oversized roadmap's names over its readable plans, once", () => {
		put(ROADMAP, roadmap);
		put(PLAN, plan);
		const before = run();
		grow(ROADMAP, roadmap);
		put(PLAN, `${plan}<task>\n<name>Add tests</name>\n</task>\n`);
		const after = run();
		for (const title of ["Base", "scaffold", "Write parser"])
			expect(after.get(title)?.map((n) => n.id)).toEqual(
				before.get(title)?.map((n) => n.id),
			);
		expect(after.get("Add tests")).toHaveLength(1);
	});
});

describe("BMAD epics, sprint file and stories", () => {
	const EPICS = "docs/epics.md";
	const STORY = "docs/stories/1.1.login.md";
	const epics = "## Epic 1: Accounts\n\n### Story 1.1: Login page\n";
	const story = (status: string) =>
		`# Story 1.1: Login page\n\n## Status\n\n${status}\n\n## Tasks\n\n- [ ] Build form\n`;

	it("keeps an oversized story under its epic, once", () => {
		put(EPICS, epics);
		put(STORY, story("In Progress"));
		const before = run();
		grow(STORY, story("In Progress"));
		const after = run();
		expect(after.get("Login page")?.map((n) => [n.id, n.under])).toEqual(
			before.get("Login page")?.map((n) => [n.id, n.under]),
		);
		expect(after.get("Build form")).toEqual(before.get("Build form"));
	});

	it("keeps an oversized epics file's names over its readable stories", () => {
		put(EPICS, epics);
		put(STORY, story("In Progress"));
		const before = run();
		grow(EPICS, epics);
		put(STORY, story("Done"));
		const after = run();
		expect(after.get("Accounts")?.map((n) => n.id)).toEqual(
			before.get("Accounts")?.map((n) => n.id),
		);
		expect(after.get("Login page")).toHaveLength(1);
		expect(after.get("Login page")?.[0].status).toBe("done");
	});
});

// One file holds everything under each of these; their groups have no file.
describe("spec-kit features and Task Master tags", () => {
	it("keeps one oversized feature of a nested project, once, beside a fresh one", () => {
		const a = "web/specs/001-a/tasks.md";
		const b = "web/specs/002-b/tasks.md";
		const text = (task: string, box: string) =>
			`# Tasks\n\n## Phase ${task}\n\n- [${box}] T001 ${task}\n`;
		put(a, text("alpha", " "));
		put(b, text("beta", " "));
		put("specs/003-c/tasks.md", text("gamma", " "));
		const before = run();
		grow(a, text("alpha", " "));
		put(b, text("beta", "x"));
		const after = run();
		expect(after.get("alpha")).toEqual(before.get("alpha"));
		expect(after.get("beta")).toEqual([
			{ ...before.get("beta")?.[0], status: "completed" },
		]);
		expect(after.get("web")).toHaveLength(1);
	});

	it("keeps an oversized tagged task file as it was", () => {
		const tasks = ".taskmaster/tasks/tasks.json";
		const json = JSON.stringify({
			master: { tasks: [{ id: 1, title: "parse", status: "review" }] },
			next: { tasks: [{ id: 1, title: "emit", status: "pending" }] },
		});
		put(tasks, json);
		const before = run();
		put(tasks, `${json}${" ".repeat(2_600_000)}`);
		expect(run()).toEqual(before);
	});
});

describe("a readable file that says where it sits now", () => {
	const PARENT = "backlog/tasks/task-1 - One.md";
	const task = (id: string, title: string, parent?: string) =>
		`---\nid: ${id}\ntitle: ${title}\nstatus: To Do\n${parent ? `parent_task_id: ${parent}\n` : ""}---\n`;

	it.each([
		["moved to another parent", "TASK-2", "Two"],
		["no longer a subtask", undefined, "Backlog.md"],
	])("is believed: %s", (_, parent, under) => {
		put(PARENT, task("TASK-1", "One"));
		put("backlog/tasks/task-2 - Two.md", task("TASK-2", "Two"));
		put("backlog/tasks/task-3 - Kid.md", task("TASK-3", "Kid", "TASK-1"));
		const [first] = run().get("Kid") ?? [];
		grow(PARENT, task("TASK-1", "One"));
		put("backlog/tasks/task-3 - Kid.md", task("TASK-3", "Kid", parent));
		expect(run().get("Kid")).toEqual([
			{ id: first.id, status: "To Do", under },
		]);
	});
});

describe("work to recover an oversized checklist", () => {
	it("grows with the file, not with its square", () => {
		const list = Array.from({ length: 4000 }, (_, i) => `- [ ] item ${i}`).join(
			"\n",
		);
		put("TODO.md", list);
		createPlanSync(dir, readers).sync();
		grow("TODO.md", list);
		// Every list element any step walks while recovering, whoever walks it.
		let visited = 0;
		const counted = (
			["filter", "flatMap", "find", "some", "map", "indexOf"] as const
		).map((name) => {
			const real = Array.prototype[name] as (...a: unknown[]) => unknown;
			return vi.spyOn(Array.prototype, name).mockImplementation(function (
				this: unknown[],
				...args: unknown[]
			) {
				visited += this.length;
				return real.apply(this, args);
			} as never);
		});
		createPlanSync(dir, readers).sync();
		for (const spy of counted) spy.mockRestore();
		expect(visited).toBeLessThan(60 * 4000);
		expect(run().get("item 3999")).toHaveLength(1);
	});
});
