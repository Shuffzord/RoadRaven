/**
 * A plan file that cannot be read keeps its last text only while one watcher
 * runs. Nothing survives a restart, and nothing crosses between projects.
 */
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanRoadmapNode } from "../../src/plans/build";
import { readers } from "../../src/plans/readers/index";
import { createPlanSync } from "../../src/plans/watch";
import { linksWork } from "./can-symlink";

/** A file the system will not open, without needing permission bits. */
const locked = vi.hoisted(() => ({ path: "" }));
vi.mock("node:fs", async (original) => {
	const real = await original<typeof import("node:fs")>();
	const readFileSync = (path: unknown, options?: unknown) => {
		if (path === locked.path)
			throw Object.assign(new Error("locked"), { code: "EACCES" });
		return real.readFileSync(path as string, options as "utf-8");
	};
	return { ...real, readFileSync, default: { ...real, readFileSync } };
});

let top: string;
let dir: string;
const put = (path: string, text: string, root = dir) => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), text);
};
const tooBig = `- [ ] big card\n${"x".repeat(2_600_000)}`;
const grow = (path: string, root = dir) => put(path, tooBig, root);
const viewOf = (root: string) => join(root, ".roadraven", "plans.roadmap.json");
const nodes = (out = viewOf(dir)): PlanRoadmapNode[] =>
	JSON.parse(readFileSync(out, "utf-8")).nodes;
const flat = (list: PlanRoadmapNode[]): PlanRoadmapNode[] =>
	list.flatMap((n) => [n, ...flat(n.children ?? [])]);
const cards = (out?: string) =>
	flat(nodes(out)).map((n) => `${n.title}: ${n.status}`);
const ids = (out?: string) =>
	Object.fromEntries(flat(nodes(out)).map((n) => [n.title, n.id]));
const run = (root = dir, out?: string) =>
	createPlanSync(root, readers, out).sync();

beforeEach(() => {
	top = mkdtempSync(join(tmpdir(), "unread-"));
	dir = join(top, "proj");
	mkdirSync(dir);
});
afterEach(() => {
	locked.path = "";
	vi.useRealTimers();
	rmSync(top, { recursive: true, force: true });
});

/** A watcher over `dir`, and a way to let it look again. */
function watching(out?: string) {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	const sync = createPlanSync(dir, readers, out);
	sync.sync();
	const onChange = vi.fn();
	const watch = sync.watch(onChange);
	return {
		look: () => vi.advanceTimersByTime(6000),
		stop: watch.stop,
		problems: () => onChange.mock.calls.at(-1)?.[0] ?? [],
	};
}

describe("two projects sharing one --out", () => {
	/** A's view, with a card whose id A carried over a rewording. */
	function projectA(out: string) {
		put("TODO.md", "- [ ] write the old release notes\n");
		run(dir, out);
		put("TODO.md", "- [ ] write the new release notes\n");
		run(dir, out);
		return ids(out)["write the new release notes"];
	}
	function projectB() {
		const b = join(top, "b");
		put("PLAN.md", "- [ ] write the new release notes\n", b);
		grow("TODO.md", b);
		return b;
	}
	/** What B shows when nothing was there before it. */
	function alone(b: string) {
		const out = join(top, "alone.json");
		run(b, out);
		return nodes(out);
	}

	it.each([
		["A's view deleted first", true],
		["A's view still there", false],
	])("B's view holds nothing of A's, with %s", (_name, remove) => {
		const out = join(top, "shared.json");
		const carried = projectA(out);
		const b = projectB();
		if (remove) rmSync(out);
		const { problems } = run(b, out);
		expect(nodes(out)).toEqual(alone(b));
		expect(ids(out)["write the new release notes"]).not.toBe(carried);
		expect(problems.map((p) => p.path)).toEqual(
			remove ? ["TODO.md"] : ["TODO.md", out],
		);
	});

	it("says once that --out held another folder's view", () => {
		const out = join(top, "shared.json");
		projectA(out);
		const b = projectB();
		expect(run(b, out).problems.at(-1)?.message).toBe(
			'held "proj plans", the view of another folder; it now holds this one',
		);
		expect(run(b, out).problems.map((p) => p.path)).toEqual(["TODO.md"]);
	});

	it("B's view holds nothing of A's while A's watcher runs", () => {
		const out = join(top, "shared.json");
		put("TODO.md", "- [ ] only in A\n");
		const a = watching(out);
		const b = projectB();
		run(b, out);
		expect(nodes(out)).toEqual(alone(b));
		a.stop();
	});

	it("a renamed project keeps its ids in its own view", () => {
		put("TODO.md", "- [ ] write the old release notes\n");
		run();
		put("TODO.md", "- [ ] write the new release notes\n");
		run();
		const before = ids()["write the new release notes"];
		const moved = join(top, "moved");
		renameSync(dir, moved);
		run(moved);
		expect(ids(viewOf(moved))["write the new release notes"]).toBe(before);
	});
});

describe("a file deleted and recreated while watching", () => {
	it("does not bring back the deleted task, live or after a restart", () => {
		put("TODO.md", "- [ ] old card\n");
		put("PLAN.md", "- [ ] other card\n");
		const a = watching();
		rmSync(join(dir, "TODO.md"));
		a.look();
		expect(cards().join()).not.toContain("old card");
		grow("TODO.md");
		a.look();
		a.stop();
		expect(cards().join()).not.toContain("old card");
		expect(a.problems()).toEqual([
			expect.objectContaining({ path: "TODO.md" }),
		]);
		run();
		expect(cards().join()).not.toContain("old card");
	});
});

describe("an unreadable file", () => {
	beforeEach(() => {
		put("TODO.md", "- [ ] first\n");
		put("PLAN.md", "- [ ] big card\n");
	});

	it("keeps its cards while the watcher that read it runs", () => {
		const a = watching();
		grow("PLAN.md");
		put("TODO.md", "- [x] first\n");
		a.look();
		a.stop();
		expect(cards()).toContain("big card: not-started");
		expect(cards()).toContain("first: done");
	});

	it("is left out and named after a restart, and the others update", () => {
		run();
		grow("PLAN.md");
		put("TODO.md", "- [x] first\n");
		const { problems } = run();
		expect(cards()).toContain("first: done");
		expect(cards().join()).not.toContain("big card");
		expect(problems).toEqual([expect.objectContaining({ path: "PLAN.md" })]);
	});

	it("that cannot be opened keeps its cards only while watched", () => {
		const a = watching();
		locked.path = join(dir, "PLAN.md");
		put("TODO.md", "- [x] first\n");
		a.look();
		a.stop();
		expect(cards()).toContain("big card: not-started");
		const { problems } = run();
		expect(cards().join()).not.toContain("big card");
		expect(problems).toEqual([
			{ path: "PLAN.md", message: "cannot be read (EACCES)" },
		]);
	});

	it("has unchanged cards keep their ids once it is readable again", () => {
		run();
		const before = ids();
		grow("PLAN.md");
		run();
		put("PLAN.md", "- [ ] big card\n");
		run();
		expect(ids()).toEqual(before);
	});

	it("may give a moved card a new id once it is readable again", () => {
		put("PLAN.md", "## A\n- [ ] ship it\n## B\n- [ ] other\n");
		run();
		put("PLAN.md", "## A\n## B\n- [ ] other\n- [ ] ship it\n");
		run();
		const moved = ids();
		grow("PLAN.md");
		run();
		put("PLAN.md", "## A\n## B\n- [ ] other\n- [ ] ship it\n");
		run();
		expect(ids()["ship it"]).not.toBe(moved["ship it"]);
		expect(ids().other).toBe(moved.other);
	});

	it("leaves no copy of any plan text outside the project", () => {
		const home = join(top, "home");
		for (const name of ["HOME", "XDG_CONFIG_HOME", "LOCALAPPDATA"])
			vi.stubEnv(name, home);
		run();
		grow("PLAN.md");
		run();
		vi.unstubAllEnvs();
		expect(existsSync(home)).toBe(false);
	});
});

describe("Task Master's state.json that stops parsing while watched", () => {
	it("is named, and the current tag stays", () => {
		const tag = (title: string) => ({
			tasks: [{ id: 1, title, status: "pending" }],
		});
		put(
			".taskmaster/tasks/tasks.json",
			JSON.stringify({ alpha: tag("a"), beta: tag("b") }),
		);
		put(".taskmaster/state.json", '{"currentTag":"beta"}');
		const a = watching();
		const before = cards();
		put(".taskmaster/state.json", '{"curr');
		a.look();
		a.stop();
		expect(cards()).toEqual(before);
		expect(a.problems()).toEqual([
			expect.objectContaining({ path: ".taskmaster/state.json" }),
		]);
	});
});

const conflict = (ours: string, theirs: string) =>
	`<<<<<<< HEAD\n${ours}\n=======\n${theirs}\n>>>>>>> x\n`;

describe("merge conflict markers", () => {
	const task = (status: string) =>
		`---\nid: task-1\ntitle: Basket\n${status}\n---\n`;
	const backlog = "backlog/tasks/task-1 - Basket.md";
	const cases = [
		[
			"a checklist",
			"TODO.md",
			"- [ ] ship it\n",
			conflict("- [x] ship it", "- [ ] ship it"),
		],
		[
			"Backlog.md front matter",
			backlog,
			task("status: Done"),
			task(conflict("status: Done", "status: To Do")),
		],
		[
			"an emptied tasks.json",
			".taskmaster/tasks/tasks.json",
			'{"tasks":[{"id":1,"title":"parse","status":"done"}]}',
			"",
		],
	];

	it.each(
		cases,
	)("keep what was last read while watching: %s", (_name, path, good, bad) => {
		put(path, good);
		const a = watching();
		const before = cards();
		put(path, bad);
		a.look();
		a.stop();
		expect(cards()).toEqual(before);
	});

	it("after a restart, show a checklist as it stands and name it", () => {
		put("TODO.md", "- [ ] ship it\n");
		run();
		put("TODO.md", conflict("- [x] ship it", "- [ ] ship it"));
		const { problems } = run();
		expect(cards().filter((c) => c.startsWith("ship it"))).toEqual([
			"ship it: done",
			"ship it: not-started",
		]);
		expect(problems.map((p) => p.path)).toEqual(["TODO.md"]);
	});

	it.each([
		["front matter", backlog, task(conflict("status: Done", "status: To Do"))],
		["JSON", ".taskmaster/tasks/tasks.json", conflict('{"tasks":[]}', "{}")],
		[
			"YAML",
			"docs/sprint-status.yaml",
			conflict(
				"development_status:\n  1-1-a: done",
				"development_status:\n  1-1-a: review",
			),
		],
	])("after a restart, leave out and name conflicted %s", (_name, path, text) => {
		put("PLAN.md", "- [ ] other card\n");
		put(path, text);
		const { problems } = run();
		expect(cards().join()).not.toMatch(/Basket|1-1-a|<<<|>>>/);
		expect(problems.map((p) => p.path)).toContain(path);
	});

	it("quoted in a code block, are an ordinary file", () => {
		put("TODO.md", `\`\`\`\n${conflict("a", "b")}\`\`\`\n- [ ] one\n`);
		expect(run().problems).toEqual([]);
	});
});

describe("front matter and fences in damaged files", () => {
	const path = "backlog/tasks/task-1 - A.md";
	const inside = conflict("status: Done", "status: To Do");
	const meta = `---\nid: task-1\ntitle: A\n${inside}---\n`;

	it.each([
		["not closed", "---\nid: task-1\ntitle: A\n"],
		["conflicted after a blank line", `\n${meta}`],
		[
			"conflicted as a whole",
			conflict(
				"---\nid: task-1\ntitle: A\n---",
				"---\nid: task-1\ntitle: A\n---",
			),
		],
	])("after a restart, leaves out front matter that is %s", (_name, text) => {
		put("PLAN.md", "- [ ] other card\n");
		put(path, text);
		const { problems } = run();
		expect(cards().filter((c) => /^A\b/.test(c))).toEqual([]);
		expect(problems.map((p) => p.path)).toContain(path);
	});

	it("shows markdown that only starts with a rule", () => {
		put("TODO.md", `---\n\n${conflict("- [x] a", "- [ ] a")}`);
		run();
		expect(cards()).toContain("a: done");
	});

	it("sees markers whose sides open code fences", () => {
		put("TODO.md", "- [ ] ship it\n");
		const a = watching();
		put("TODO.md", conflict("- [x] ship it\n```", "- [ ] ship it\n```"));
		a.look();
		a.stop();
		expect(cards()).toContain("ship it: not-started");
		expect(a.problems()).toHaveLength(1);
	});
});

describe("what a watcher remembers", () => {
	it.skipIf(!linksWork)(
		"is forgotten when a link takes the file's place",
		() => {
			put("TODO.md", "- [ ] old card\n");
			put("PLAN.md", "- [ ] other card\n");
			const a = watching();
			rmSync(join(dir, "TODO.md"));
			symlinkSync(join(dir, "PLAN.md"), join(dir, "TODO.md"));
			a.look();
			rmSync(join(dir, "TODO.md"));
			grow("TODO.md");
			a.look();
			a.stop();
			expect(cards().join()).not.toContain("old card");
		},
	);

	it("covers a legacy tasks.json caught half written", () => {
		const path = "tasks/tasks.json";
		put(path, '{"tasks":[{"id":1,"title":"parse","status":"done"}]}');
		const a = watching();
		const before = cards();
		put(path, "{");
		a.look();
		a.stop();
		expect(cards()).toEqual(before);
		expect(a.problems()).toEqual([expect.objectContaining({ path })]);
	});
});

describe("a Backlog.md subtask", () => {
	const file = (id: string, title: string, more = "") =>
		`---\nid: ${id}\ntitle: ${title}\nstatus: To Do\n${more}---\n`;
	const child = "backlog/tasks/task-3 - Child.md";

	it("keeps its id when moved to another parent, and when it has none", () => {
		put("backlog/tasks/task-1 - One.md", file("task-1", "One"));
		put("backlog/tasks/task-2 - Two.md", file("task-2", "Two"));
		put(child, file("task-3", "Child", "parent_task_id: task-1\n"));
		run();
		const { Child } = ids();
		put(child, file("task-3", "Child", "parent_task_id: task-2\n"));
		run();
		expect(ids().Child).toBe(Child);
		put(child, file("task-3", "Child"));
		run();
		expect(ids().Child).toBe(Child);
	});
});
