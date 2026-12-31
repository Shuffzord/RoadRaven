import {
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoadmapSchemaSchema } from "../../../../packages/core/src/schema";
import {
	buildKeepingLastGood,
	buildRoadmap,
	type PlanRoadmapNode,
} from "../../src/plans/build";
import type { PlanNode, PlanReader } from "../../src/plans/types";
import { createPlanSync } from "../../src/plans/watch";

/** A minimal format: one "title|status|stableKey" per line. */
const lines: PlanReader = {
	format: "lines",
	label: "Lines",
	matches: (p) => p.endsWith(".lines"),
	read: (files) => ({
		problems: [],
		statuses: [
			{ id: "todo", label: "todo", category: "open" },
			{ id: "a|b", label: "a or b", category: "done" },
		],
		nodes: files.map((f) => ({
			title: f.path,
			status: "todo",
			children: f.text
				.split("\n")
				.filter(Boolean)
				.map((line): PlanNode => {
					const [title, status = "todo", stableKey] = line.split("~");
					return { title, status, stableKey };
				}),
		})),
	}),
};

type Built = ReturnType<typeof buildRoadmap>["roadmap"];
const build = (text: string, previous: Built | null = null) =>
	buildRoadmap("t", [lines], [{ path: "a.lines", text }], previous).roadmap;
const items = (r: Built): PlanRoadmapNode[] =>
	r.nodes[0].children?.[0].children?.[0].children ?? [];
const idByTitle = (r: Built) =>
	Object.fromEntries(items(r).map((n) => [n.title, n.id]));

describe("node identity across re-reads", () => {
	const first = build("write parser\nadd tests\nship it");

	it("keeps ids when lines are reordered, inserted or ticked", () => {
		const next = build(
			"ship it\nnew first step\nwrite parser~a|b\nadd tests",
			first,
		);
		for (const title of ["write parser", "add tests", "ship it"])
			expect(idByTitle(next)[title]).toBe(idByTitle(first)[title]);
		expect(Object.values(idByTitle(first))).not.toContain(
			idByTitle(next)["new first step"],
		);
	});

	it("keeps the id of a reworded line", () => {
		const next = build("write parser\nadd unit tests\nship it", first);
		expect(idByTitle(next)["add unit tests"]).toBe(
			idByTitle(first)["add tests"],
		);
	});

	it("keeps the id of a line reworded and moved to another file", () => {
		const two = (files: [string, string][], previous: Built | null = null) =>
			buildRoadmap(
				"t",
				[lines],
				files.map(([path, text]) => ({ path, text })),
				previous,
			).roadmap;
		const flat = (nodes: PlanRoadmapNode[]): PlanRoadmapNode[] =>
			nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);
		const before = two([["a.lines", "check the help texts\nrun tests"]]);
		const after = two(
			[
				["a.lines", "run tests"],
				["b.lines", "review the help texts"],
			],
			before,
		);
		const id = (r: Built, t: string) =>
			flat(r.nodes).find((n) => n.title === t)?.id;
		expect(id(after, "review the help texts")).toBe(
			id(before, "check the help texts"),
		);
	});

	it("keeps the id of a line rewritten in place", () => {
		const next = build("write parser\ncover edge cases\nship it", first);
		expect(idByTitle(next)["cover edge cases"]).toBe(
			idByTitle(first)["add tests"],
		);
	});

	it("gives a returning line the id it had", () => {
		const gone = build("write parser\nship it", first);
		const back = build("write parser\nadd tests\nship it", gone);
		expect(idByTitle(back)).toEqual(idByTitle(first));
	});

	it("tells repeated ids and titles apart", () => {
		const r = build("x~todo~42\ny~todo~42\nx~todo~42");
		expect(new Set(items(r).map((n) => n.id)).size).toBe(3);
		const again = build("x~todo~42\ny~todo~42\nx~todo~42", r);
		expect(items(again)).toEqual(items(r));
	});

	it("builds a roadmap the core schema accepts, with separator characters removed", () => {
		const r = build("done thing~a|b");
		expect(RoadmapSchemaSchema.safeParse(r).success).toBe(true);
		expect(items(r)[0].status).toBe("a/b");
	});
});

describe("a file that cannot be read for a moment", () => {
	it("keeps its last nodes and ids, and still reports the problem", () => {
		const fragile: PlanReader = {
			...lines,
			read: (files) =>
				files[0].text.startsWith("<<<<<<<")
					? {
							nodes: [],
							statuses: [],
							problems: [{ path: files[0].path, message: "conflict" }],
						}
					: lines.read(files),
		};
		const memory = new Map<string, string>();
		const run = (text: string, previous: Built | null) =>
			buildKeepingLastGood(
				"t",
				[fragile],
				[{ path: "a.lines", text }],
				previous,
				memory,
			);
		const good = run("one\ntwo", null).roadmap;
		const broken = run("<<<<<<< HEAD\none", good);
		expect(broken.roadmap).toEqual(good);
		expect(broken.problems).toHaveLength(1);
	});
});

describe("watching", () => {
	let dir: string;
	let stop: (() => void) | undefined;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "plans-"));
	});
	afterEach(() => {
		stop?.();
		rmSync(dir, { recursive: true, force: true });
	});

	it("rewrites in place within the latency budget, and never touches the plan file", async () => {
		const plan = join(dir, "a.lines");
		writeFileSync(plan, "one\n");
		const sync = createPlanSync(dir, [lines]);
		sync.sync();
		const inode = statSync(sync.out).ino;
		const written = new Promise<number>((resolve) => {
			const watching = sync.watch(() => resolve(Date.now()));
			stop = () => watching.stop();
		});
		const edited = Date.now();
		// The atomic save most editors do.
		writeFileSync(`${plan}.tmp`, "one\ntwo\n");
		renameSync(`${plan}.tmp`, plan);
		expect((await written) - edited).toBeLessThan(400);
		expect(readFileSync(sync.out, "utf-8")).toContain('"two"');
		expect(statSync(sync.out).ino).toBe(inode);
		expect(readFileSync(plan, "utf-8")).toBe("one\ntwo\n");
		expect(readFileSync(join(dir, ".roadraven", ".gitignore"), "utf-8")).toBe(
			"*\n",
		);
	});

	it("puts its tree back when a late save leaves an older one there", async () => {
		writeFileSync(join(dir, "a.lines"), "one\n");
		const sync = createPlanSync(dir, [lines]);
		sync.sync();
		const current = readFileSync(sync.out, "utf-8");
		writeFileSync(sync.out, current.replace('"one"', '"stale"'));
		const watching = sync.watch(vi.fn());
		stop = () => watching.stop();
		await vi.waitFor(
			() => expect(readFileSync(sync.out, "utf-8")).toBe(current),
			{ timeout: 4000, interval: 100 },
		);
	}, 8000);
});

describe("what the held-out repos showed", () => {
	it("keeps the id of a title longer than the tree shows", () => {
		const long = `fixed: ${"word ".repeat(100)}`;
		const text = `${long}one\n${long}two\n`;
		const first = build(text);
		expect(items(build(text, first))).toEqual(items(first));
	});

	it("never calls a finished group cancelled", () => {
		const reader: PlanReader = {
			...lines,
			read: () => ({
				problems: [],
				statuses: [
					{ id: "cancelled", label: "Cancelled", category: "done" },
					{ id: "done", label: "Done", category: "done" },
				],
				nodes: [{ title: "a", status: "done" }],
			}),
		};
		const r = buildRoadmap("t", [reader], [{ path: "a.lines", text: "" }]);
		expect(r.roadmap.nodes[0].status).toBe("done");
	});
});

describe("where a node is edited", () => {
	it("is recorded for every node, inherited from the file it came from", () => {
		const r = build("one\ntwo");
		for (const node of items(r))
			expect(node.metadata).toMatchObject({ source: "a.lines" });
	});
});
