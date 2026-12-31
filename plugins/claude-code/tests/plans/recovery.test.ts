import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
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

let top: string;
let dir: string;
const put = (path: string, text: string, root = dir) => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), text);
};
const flat = (nodes: PlanRoadmapNode[]): PlanRoadmapNode[] =>
	nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);
const cards = (out = join(dir, ".roadraven", "plans.roadmap.json")) =>
	flat(JSON.parse(readFileSync(out, "utf-8")).nodes).map(
		(n) => `${n.title}: ${n.status}`,
	);
const grow = (path: string, root = dir) =>
	put(path, `- [ ] filler\n${"x".repeat(2_600_000)}`, root);
const run = (root = dir, out?: string) =>
	createPlanSync(root, readers, out).sync();
const conflict = (ours: string, theirs: string) =>
	`<<<<<<< HEAD\n${ours}\n=======\n${theirs}\n>>>>>>> x\n`;

beforeEach(() => {
	top = mkdtempSync(join(tmpdir(), "recovery-"));
	dir = join(top, "proj");
	mkdirSync(dir);
});
afterEach(() => {
	vi.useRealTimers();
	rmSync(top, { recursive: true, force: true });
});

describe("whose last reading is used", () => {
	it("never another project's, when two share an --out", () => {
		const out = join(top, "v.json");
		put("TODO.md", "- [ ] secret of A\n");
		run(dir, out);
		const other = join(top, "other");
		put("TODO.md", "- [ ] B task\n", other);
		grow("TODO.md", other);
		put("PLAN.md", "- [ ] B plan\n", other);
		run(other, out);
		expect(cards(out).join()).not.toContain("secret of A");
	});

	it("the same project's, reached through a link", () => {
		put("TODO.md", "- [ ] one\n");
		put("PLAN.md", "- [ ] two\n");
		run();
		grow("TODO.md");
		const link = join(top, "link");
		symlinkSync(dir, link);
		run(link);
		expect(cards()).toContain("one: not-started");
	});
});

describe("a file with merge conflict markers", () => {
	const task = (status: string) =>
		`---\nid: task-1\ntitle: Basket\n${status}\n---\n`;
	const path = "backlog/tasks/task-1 - Basket.md";

	it("in Backlog.md front matter, is read as it last was", () => {
		put(path, task("status: Done"));
		run();
		const before = cards();
		put(path, task(conflict("status: Done", "status: To Do")));
		const { problems } = run();
		expect(cards()).toEqual(before);
		expect(problems.map((p) => p.path)).toContain(path);
	});

	it("in a checklist, shows no card twice", () => {
		put("TODO.md", "- [ ] ship it\n");
		run();
		put("TODO.md", conflict("- [x] ship it", "- [ ] ship it"));
		run();
		expect(cards().filter((c) => c.startsWith("ship it"))).toEqual([
			"ship it: not-started",
		]);
	});

	it("never read before, is shown as it stands and named", () => {
		put("TODO.md", conflict("- [x] ours", "- [ ] theirs"));
		const { problems } = run();
		expect(cards().join()).toContain("theirs");
		expect(problems).toEqual([expect.objectContaining({ path: "TODO.md" })]);
	});

	it("quoted in a code block, is an ordinary file", () => {
		const quoted = `\`\`\`\n${conflict("a", "b")}\`\`\`\n- [ ] one\n`;
		put("TODO.md", quoted);
		expect(run().problems).toEqual([]);
		put("TODO.md", quoted.replace("[ ]", "[x]"));
		run();
		expect(cards()).toContain("one: done");
	});
});

describe("a Task Master file that stops reading", () => {
	const tasks = ".taskmaster/tasks/tasks.json";
	const state = ".taskmaster/state.json";
	const tag = (title: string) => ({
		tasks: [{ id: 1, title, status: "pending" }],
	});
	beforeEach(() => {
		put(tasks, JSON.stringify({ alpha: tag("a"), beta: tag("b") }));
		put(state, '{"currentTag":"beta"}');
	});

	it.each([
		["state.json in conflict", state, conflict('{"a":1}', '{"a":2}')],
		["state.json cut short", state, '{"curr'],
		["state.json empty", state, ""],
		["tasks.json empty", tasks, ""],
	])("keeps what it said: %s", (_name, path, text) => {
		run();
		const before = cards();
		put(path, text);
		run();
		expect(cards()).toEqual(before);
	});
});

const root = process.getuid?.() === 0;

describe("a file that may not be opened", () => {
	it.skipIf(root || process.platform === "win32")(
		"is read as it last was and named",
		() => {
			put("TODO.md", "- [ ] one\n");
			put("PLAN.md", "- [ ] two\n");
			run();
			chmodSync(join(dir, "TODO.md"), 0);
			const { problems } = run();
			expect(cards()).toContain("one: not-started");
			expect(problems.map((p) => p.path)).toEqual(["TODO.md"]);
		},
	);
});

describe("a file deleted while watching", () => {
	it("does not come back as its old self when recreated unreadable", () => {
		vi.useFakeTimers();
		put("TODO.md", "- [ ] old card\n");
		put("PLAN.md", "- [ ] two\n");
		const sync = createPlanSync(dir, readers);
		sync.sync();
		const watching = sync.watch(vi.fn());
		rmSync(join(dir, "TODO.md"));
		vi.advanceTimersByTime(6000);
		grow("TODO.md");
		vi.advanceTimersByTime(6000);
		watching.stop();
		expect(cards().join()).not.toContain("old card");
	});
});
