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
const put = (path: string, text: string) => {
	mkdirSync(dirname(join(dir, path)), { recursive: true });
	writeFileSync(join(dir, path), text);
};
const flat = (nodes: PlanRoadmapNode[]): PlanRoadmapNode[] =>
	nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);
const view = () =>
	JSON.parse(
		readFileSync(join(dir, ".roadraven", "plans.roadmap.json"), "utf-8"),
	);
const steps = () =>
	flat(view().nodes)
		.filter((n) => n.type === "step")
		.map((n) => `${n.title}: ${n.status}`);
const ids = () =>
	Object.fromEntries(flat(view().nodes).map((n) => [n.title, n.id]));
const grow = (path: string) =>
	put(path, `- [ ] big one\n${"x".repeat(2_600_000)}`);

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "over-"));
	put("PLAN.md", "- [ ] big one\n");
	put("TODO.md", "- [ ] first\n");
});
afterEach(() => {
	vi.useRealTimers();
	rmSync(dir, { recursive: true, force: true });
});

const UPDATED = ["big one: not-started", "first: done", "second: not-started"];

describe("one oversized file beside readable ones", () => {
	it("keeps its last tree after a restart while the others update", () => {
		createPlanSync(dir, readers).sync();
		const before = ids();
		grow("PLAN.md");
		put("TODO.md", "- [x] first\n- [ ] second\n");
		const result = createPlanSync(dir, readers).sync();
		expect(steps()).toEqual(UPDATED);
		expect(ids()).toMatchObject(before);
		expect(result.problems).toEqual([
			expect.objectContaining({ path: "PLAN.md" }),
		]);
		// And again: what was carried over is still there to carry.
		createPlanSync(dir, readers).sync();
		expect(steps()).toEqual(UPDATED);
	});

	it("lets the others update while watching", () => {
		vi.useFakeTimers();
		const sync = createPlanSync(dir, readers);
		sync.sync();
		const watching = sync.watch(vi.fn());
		grow("PLAN.md");
		put("TODO.md", "- [x] first\n- [ ] second\n");
		vi.advanceTimersByTime(6000);
		watching.stop();
		expect(steps()).toEqual(UPDATED);
	});

	it("is left out, with its problem, when there is no earlier tree of it", () => {
		rmSync(join(dir, "PLAN.md"));
		createPlanSync(dir, readers).sync();
		grow("PLAN.md");
		put("TODO.md", "- [x] first\n");
		const result = createPlanSync(dir, readers).sync();
		expect(steps()).toEqual(["first: done"]);
		expect(result.problems).toHaveLength(1);
	});

	it("keeps another format's group when its only file is the oversized one", () => {
		const tasks = ".taskmaster/tasks/tasks.json";
		put(tasks, '{"tasks":[{"id":1,"title":"parse","status":"review"}]}');
		createPlanSync(dir, readers).sync();
		put(tasks, " ".repeat(2_600_000));
		createPlanSync(dir, readers).sync();
		expect(flat(view().nodes).find((n) => n.title === "parse")?.status).toBe(
			"review",
		);
	});
});
