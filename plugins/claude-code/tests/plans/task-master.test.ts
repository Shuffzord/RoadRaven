import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findPlanFiles, readPlanFiles } from "../../src/plans/files";
import { taskMasterReader as reader } from "../../src/plans/readers/task-master";
import type { PlanNode } from "../../src/plans/types";

const FIXTURES = join(
	dirname(fileURLToPath(import.meta.url)),
	"fixtures/task-master",
);

/**
 * A tree Task Master itself wrote, read as the command reads it. Which release
 * made each tree, and how, is in fixtures/task-master/README.md. The expected
 * rows are the tool's own `task-master list --all-tags --with-subtasks --json`.
 */
const tree = (name: string) => {
	const root = join(FIXTURES, name);
	return readPlanFiles(root, findPlanFiles(root, [reader]));
};

/** Cards as the tool lists them: id, status, title. */
const rows = (nodes: PlanNode[]): string[] =>
	nodes.flatMap((n) => [
		`${n.key} ${n.status} ${n.title}`,
		...rows(n.children ?? []),
	]);

const stableKeys = (nodes: PlanNode[]): (string | undefined)[] =>
	nodes.flatMap((n) => [n.stableKey, ...stableKeys(n.children ?? [])]);

/** A file nobody's tool wrote: only for input that is broken or foreign. */
const file = (path: string, data: unknown) => ({
	path,
	text: typeof data === "string" ? data : JSON.stringify(data),
});
const OWN = ".taskmaster/tasks/tasks.json";

/** What Task Master 0.15.0 and 0.43.1 list for the legacy tree, both releases alike. */
const LEGACY_ROWS = [
	"1 done Product catalogue",
	"1.1 done Model bikes",
	"1.2 done Listing page",
	"2 review Basket",
	"3 pending Card payments",
	"3.1 done Connect provider",
	"3.2 in-progress Declined card",
	"4 pending Customer accounts",
	"4.1 done Email link sign-in",
	"5 deferred Spring launch",
];

/** Our rule, not the tool's: a pending task with a started or finished subtask is under way. */
const underWay = (row: string) =>
	row === "3 pending Card payments" || row === "4 pending Customer accounts"
		? row.replace("pending", "in-progress")
		: row;

describe("Task Master trees the tool wrote", () => {
	it("shows a project with one tag as the tool lists it, with no tag level", () => {
		const { nodes, statuses, problems } = reader.read(tree("one-tag"));
		expect(rows(nodes)).toEqual([
			"1 done Product catalogue",
			"1.1 pending Model bikes and sizes",
			"1.2 pending Listing page",
			"1.3 pending Size filter",
			"2 done Basket",
			"2.1 done Add a bike to the basket",
			"2.2 done Keep the basket between visits",
			"3 in-progress Card payments",
			"3.1 done Connect the card provider",
			"3.2 in-progress Handle a declined card",
			"3.3 pending Email the receipt",
			"4 in-progress Customer accounts",
			"4.1 done Sign in by email link",
			"4.2 pending Show past orders",
			"5 review Spring launch checklist",
			"6 deferred Gift vouchers",
			"7 blocked Loyalty points",
			"8 cancelled Wholesale portal",
			"9 pending Stock sync",
			"9.1 review Read the warehouse feed",
			"9.2 deferred Write stock levels",
		]);
		expect(problems).toEqual([]);
		const category = Object.fromEntries(
			statuses.map((s) => [s.id, s.category]),
		);
		expect(category).toMatchObject({ done: "done", review: "waiting" });
	});

	it("groups by tag in the file's order when there are several", () => {
		const files = tree("five-tags");
		// The task_NNN.md files `generate` wrote beside tasks.json are not read.
		expect(files.map((f) => f.path)).toEqual([
			".taskmaster/config.json",
			".taskmaster/state.json",
			".taskmaster/tasks/tasks.json",
		]);
		const { nodes, problems } = reader.read(files);
		expect(
			Object.fromEntries(nodes.map((n) => [n.title, rows(n.children ?? [])])),
		).toEqual({
			master: [
				"1 in-progress Product catalogue",
				"1.1 done Model bikes",
				"2 review Basket",
				"2.1 pending Add to basket",
				"2.2 pending Wishlist",
				"3 pending Search",
				"8 pending Listing page",
			],
			checkout: [
				"1 in-progress Card payments",
				"1.1 done Connect provider",
				"1.2 in-progress Declined card",
				"2 pending Receipts",
				"3 deferred Refunds",
				"7 pending Reviews",
			],
			"empty-tag": [],
			"checkout-v2": [
				"1 in-progress Card payments",
				"1.1 done Connect provider",
				"1.2 in-progress Declined card",
				"2 pending Receipts",
			],
			"sprint-2": [
				"1 in-progress Product catalogue",
				"1.1 done Model bikes",
				"1.2 pending Listing page",
				"2 pending Basket",
				"2.1 pending Add to basket",
				"3 pending Search",
				"4 pending Reviews",
				"5 pending Wishlist",
			],
		});
		// A tag has no status in Task Master: the group's is rolled up from its tasks.
		expect(nodes.map((n) => [n.title, n.status])).toEqual([
			["master", "in-progress"],
			["checkout", "in-progress"],
			["empty-tag", "pending"],
			["checkout-v2", "in-progress"],
			["sprint-2", "in-progress"],
		]);
		// `task-master tags` marks checkout as the current one.
		expect(
			nodes.filter((n) => n.notes?.startsWith("Current tag.")),
		).toHaveLength(1);
		expect(nodes[1].notes).toMatch(/^Current tag\./);
		expect(problems).toEqual([]);
	});

	it("shows a pending task with a started subtask as in progress", () => {
		// The tool lists tasks 3 and 4 as pending.
		const { nodes } = reader.read(tree("legacy-migrated"));
		expect(rows(nodes)).toEqual(LEGACY_ROWS.map(underWay));
	});

	it("keeps stable keys when `migrate` moves a flat legacy file", () => {
		const before = reader.read(tree("legacy-0.15.0"));
		const after = reader.read(tree("legacy-migrated"));
		expect(rows(before.nodes)).toEqual(LEGACY_ROWS.map(underWay));
		expect(stableKeys(before.nodes)).toHaveLength(10);
		expect(stableKeys(after.nodes)).toEqual(stableKeys(before.nodes));
	});

	it("reads the empty object the tool creates before its first write as an empty plan", () => {
		// The whole file, as file-operations.ts:190 writes it; `list` shows no tasks for it.
		const { nodes, problems } = reader.read([file(OWN, "{}")]);
		expect(nodes.flatMap((n) => n.children ?? [])).toEqual([]);
		expect(problems).toEqual([]);
	});
});

describe("Task Master files the tool did not write", () => {
	it("gives repeated ids no stable key", () => {
		// Hand-made: the tool numbers a task's subtasks itself, each once.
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

	it("ignores a tasks.json that is not Task Master's", () => {
		// Hand-made: other programs' files of the same name.
		for (const data of [
			{ tasks: [{ label: "build", type: "shell" }] },
			{ a: 1 },
			{},
			"// x",
		]) {
			const result = reader.read([file("tasks/tasks.json", data)]);
			expect(result).toMatchObject({ nodes: [], problems: [] });
		}
	});

	it("reports a broken Task Master file", () => {
		// Hand-made: a merge conflict, and JSON that holds no task list.
		for (const broken of ["<<<<<<< HEAD", { a: 1 }])
			expect(reader.read([file(OWN, broken)]).problems).toHaveLength(1);
	});
});

describe("Task Master hosted storage", () => {
	// Hand-made from the tool's source, not from a run: the hosted choice of
	// `init` needs an account. It adds this block to config.json
	// (scripts/init.js:736-746), and for the local choice the one below (749-753).
	const CONFIG = ".taskmaster/config.json";
	const hosted = {
		storage: {
			type: "api",
			apiEndpoint: "https://tryhamster.com/api",
			operatingMode: "team",
		},
	};
	const local = { storage: { type: "file", operatingMode: "solo" } };
	const said = {
		path: CONFIG,
		message: expect.stringContaining("hosted service"),
		notice: true,
	};

	it("says that the tasks are not in the folder", () => {
		expect(reader.matches(CONFIG)).toBe(true);
		expect(reader.read([file(CONFIG, hosted)])).toMatchObject({
			nodes: [],
			problems: [said],
		});
	});

	it("says so beside a tasks.json left in the folder, which still shows", () => {
		const files = tree("one-tag").map((f) =>
			f.path === CONFIG
				? file(CONFIG, { ...JSON.parse(f.text), ...hosted })
				: f,
		);
		const { nodes, problems } = reader.read(files);
		expect(nodes).toHaveLength(9);
		expect(problems).toEqual([said]);
	});

	it("says nothing when the config keeps the tasks in the folder", () => {
		for (const config of [local, {}, "{"])
			expect(reader.read([file(CONFIG, config)]).problems).toEqual([]);
	});
});
