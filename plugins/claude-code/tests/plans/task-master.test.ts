import { describe, expect, it } from "vitest";
import { taskMasterReader as reader } from "../../src/plans/readers/task-master";

const file = (path: string, data: unknown) => ({
	path,
	text: typeof data === "string" ? data : JSON.stringify(data),
});
const OWN = ".taskmaster/tasks/tasks.json";

describe("task-master reader", () => {
	it("gives repeated ids no stable key", () => {
		const subtasks = [
			{ id: 42, title: "First" },
			{ id: 42, title: "Second" },
		];
		const { nodes } = reader.read([
			file(OWN, { tasks: [{ id: 1, title: "Parent", subtasks }] }),
		]);
		expect(nodes[0].children?.map((n) => n.stableKey)).toEqual([
			undefined,
			undefined,
		]);
		expect(nodes[0].stableKey).toBeDefined();
	});

	it("keeps stable keys when a flat legacy file becomes a tagged one", () => {
		const tasks = [{ id: 1, title: "Set up", status: "done" }];
		const before = reader.read([file("tasks/tasks.json", { tasks })]);
		const after = reader.read([file(OWN, { master: { tasks } })]);
		expect(after.nodes[0].stableKey).toBe(before.nodes[0].stableKey);
	});

	it("ignores a tasks.json that is not Task Master's", () => {
		for (const data of [
			{ tasks: [{ label: "build", type: "shell" }] },
			{ a: 1 },
			"// x",
		]) {
			const result = reader.read([file("tasks/tasks.json", data)]);
			expect(result).toMatchObject({ nodes: [], problems: [] });
		}
	});

	it("reports a broken Task Master file", () => {
		expect(reader.read([file(OWN, "<<<<<<< HEAD")]).problems).toHaveLength(1);
	});
});

describe("Task Master tree and statuses", () => {
	const read = (tasks: unknown) =>
		reader.read([
			{ path: ".taskmaster/tasks/tasks.json", text: JSON.stringify(tasks) },
		]);

	it("nests subtasks under their task and keeps the tool's status words", () => {
		const { nodes, statuses } = read({
			tasks: [
				{
					id: 1,
					title: "Build",
					status: "pending",
					subtasks: [
						{ id: 1, title: "Parse", status: "done" },
						{ id: 2, title: "Emit", status: "review" },
					],
				},
			],
		});
		expect(nodes.map((n) => n.title)).toEqual(["Build"]);
		expect(nodes[0].children?.map((n) => [n.title, n.status])).toEqual([
			["Parse", "done"],
			["Emit", "review"],
		]);
		// Something is done under it, so it is under way.
		expect(nodes[0].status).toBe("in-progress");
		const category = Object.fromEntries(
			statuses.map((s) => [s.id, s.category]),
		);
		expect(category).toMatchObject({ done: "done", review: "waiting" });
	});

	it("groups by tag when there are several", () => {
		const { nodes } = read({
			master: { tasks: [{ id: 1, title: "A", status: "done" }] },
			next: { tasks: [{ id: 1, title: "B", status: "pending" }] },
		});
		expect(nodes.map((n) => [n.title, n.status])).toEqual([
			["master", "done"],
			["next", "pending"],
		]);
	});
});
