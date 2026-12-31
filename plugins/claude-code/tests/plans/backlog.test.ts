import { describe, expect, it } from "vitest";
import { buildRoadmap } from "../../src/plans/build";
import { backlogReader } from "../../src/plans/readers/backlog";

const file = (path: string, lines: string[]) => ({
	path,
	text: lines.join("\n"),
});
const task = (path: string, front: string[], body: string[] = []) =>
	file(path, ["---", ...front, "---", "", ...body]);

describe("Backlog.md reader", () => {
	it("claims task files and configs, not templates or archived drafts", () => {
		const claimed = [
			"backlog/config.yml",
			".backlog/tasks/note.md",
			"work/tasks/task-1 - A.md",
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

	it("reads folded titles, milestones, subtasks and criteria", () => {
		const result = backlogReader.read([
			file("backlog/config.yml", ['statuses: ["Todo", "Doing", "Shipped"]']),
			file("backlog/milestones/m-0 - One.md", [
				"---",
				"id: m-0",
				'title: "One"',
				"---",
			]),
			task(
				"backlog/tasks/task-1 - A.md",
				[
					"id: TASK-1",
					"title: >-",
					"  A long",
					"  title",
					"status: doing",
					"milestone: m-0",
				],
				[
					"## Acceptance Criteria",
					"<!-- AC:BEGIN -->",
					"- [x] #1 first",
					"- [ ] #2 second",
					"<!-- AC:END -->",
				],
			),
			task("backlog/completed/task-1.1 - B.md", [
				"id: TASK-1.1",
				"title: B",
				"parent_task_id: TASK-1",
			]),
		]);
		expect(result.problems).toEqual([]);
		const [milestone] = result.nodes;
		expect(milestone).toMatchObject({
			title: "One",
			type: "milestone",
			status: "Doing",
		});
		const [parent] = milestone.children ?? [];
		expect(parent).toMatchObject({
			title: "A long title",
			status: "Doing",
			stableKey: "TASK-1",
		});
		expect(parent.children?.map((c) => [c.title, c.status])).toEqual([
			["first", "Shipped"],
			["second", "Todo"],
			["B", "Shipped"],
		]);
	});

	it("keeps one group for the archive and keeps only its finished tasks", () => {
		const result = backlogReader.read([
			file("backlog/archive/milestones/m-1 - Old.md", [
				"---",
				"id: m-1",
				"title: Old",
				"---",
			]),
			task("backlog/archive/tasks/task-2 - Kept.md", [
				"id: TASK-2",
				"title: Kept",
				"status: Done",
				"milestone: m-1",
			]),
			task("backlog/archive/tasks/task-3 - Cut.md", [
				"id: TASK-3",
				"title: Cut",
				"status: To Do",
			]),
		]);
		expect(result.nodes.map((n) => n.title)).toEqual(["Old"]);
		expect(result.nodes[0].children?.map((n) => n.title)).toEqual(["Kept"]);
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
