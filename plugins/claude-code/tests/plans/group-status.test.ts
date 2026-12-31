import { describe, expect, it } from "vitest";
import { buildRoadmap, type PlanRoadmapNode } from "../../src/plans/build";
import { readers } from "../../src/plans/readers/index";

const EXPECTED = {
	completed: ["Completed", "done"],
	done: ["Done", "done"],
};

const flat = (nodes: PlanRoadmapNode[]): PlanRoadmapNode[] =>
	nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);

const tasks = (...statuses: string[]) =>
	JSON.stringify({
		tasks: statuses.map((status, i) => ({ id: i + 1, title: `t${i}`, status })),
	});

const FILES: [string, string, string][] = [
	[
		"a cancelled Task Master task",
		".taskmaster/tasks/tasks.json",
		tasks("cancelled"),
	],
	[
		"deferred tasks",
		".taskmaster/tasks/tasks.json",
		tasks("deferred", "deferred"),
	],
	["cancelled checklist items", "TODO.md", "- [-] ~~a~~\n- [-] ~~b~~\n"],
	[
		"cancelled spec-kit tasks",
		"specs/001-a/tasks.md",
		"## P\n- [-] T001 ~~a~~\n",
	],
	[
		"an abandoned backlog task",
		"backlog/tasks/task-1 - a.md",
		"---\nid: task-1\ntitle: a\nstatus: Cancelled\n---\n",
	],
];

describe("a group's status", () => {
	it.each(FILES)("says what it is for %s", (_, path, text) => {
		const { roadmap } = buildRoadmap("t", readers, [{ path, text }]);
		const byId = new Map(roadmap.statusConfig.map((s) => [s.id, s]));
		for (const node of flat(roadmap.nodes)) {
			const entry = byId.get(node.status);
			expect(entry, node.status).toBeDefined();
			if (node.status === "completed")
				expect([entry?.label, entry?.category]).toEqual(EXPECTED.completed);
		}
		for (const entry of roadmap.statusConfig)
			if (entry.label === "In Progress") expect(entry.category).toBe("active");
	});

	it("is done, by name, when everything under it was cancelled", () => {
		const { roadmap } = buildRoadmap("t", readers, [
			{ path: ".taskmaster/tasks/tasks.json", text: tasks("cancelled") },
		]);
		const root = roadmap.nodes[0];
		expect(roadmap.statusConfig.find((s) => s.id === root.status)).toEqual({
			id: "completed",
			label: "Completed",
			category: "done",
		});
	});
});
