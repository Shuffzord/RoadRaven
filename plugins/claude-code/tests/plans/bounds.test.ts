/** Hostile or huge input must cost bounded work: the process is also the host. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const hashes = vi.hoisted(() => ({ count: 0 }));
vi.mock("node:crypto", async (original) => {
	const real = await original<typeof import("node:crypto")>();
	return {
		...real,
		createHash: (name: string) => {
			hashes.count++;
			return real.createHash(name);
		},
	};
});

import { buildRoadmap } from "../../src/plans/build";
import { readPlanFiles } from "../../src/plans/files";
import { assignIds, type PreviousNode, work } from "../../src/plans/identity";
import { inner, stripSpans } from "../../src/plans/text";
import type {
	PlanFile,
	PlanNode,
	PlanProblem,
	PlanReader,
} from "../../src/plans/types";

const nodes = (titles: string[]): PlanNode[] =>
	titles.map((title) => ({ title, status: "x" }));
const previousFrom = (next: PlanNode[]): PreviousNode[] => {
	const ids = assignIds(next, []);
	return next.map((n) => ({ id: ids.get(n) as string, title: n.title }));
};

describe("bounded work", () => {
	it("names same-titled siblings without rehashing each earlier one", () => {
		hashes.count = 0;
		const ids = assignIds(nodes(Array(2000).fill("same")), []);
		expect(new Set(ids.values()).size).toBe(2000);
		expect(hashes.count).toBeLessThanOrEqual(2 * 2000);
	});

	it("stops comparing words when thousands of siblings were rewritten", () => {
		const title = (word: string) =>
			Array.from({ length: 3000 }, (_, i) => `alpha beta gamma ${word} n${i}`);
		const before = previousFrom(nodes(title("old")));
		const after = nodes(title("new").reverse());
		const ids = assignIds(after, before);
		const old = new Set(before.map((b) => b.id));
		const carried = [...ids.values()].filter((id) => old.has(id)).length;
		expect(carried).toBeGreaterThan(0);
		expect(carried).toBeLessThan(1000);
	});

	it("gives readers no line or run of spaces long enough to stall a pattern", () => {
		let seen: PlanFile[] = [];
		const spy: PlanReader = {
			format: "spy",
			label: "Spy",
			matches: () => true,
			read: (files) => {
				seen = files;
				return { nodes: [], statuses: [], problems: [] };
			},
		};
		const long = `- [ ] ${"(done ".repeat(50_000)}\n- [ ] a${" ".repeat(9000)}b`;
		buildRoadmap(
			"t",
			[spy],
			[
				{ path: "a.md", text: long },
				{ path: "a.json", text: long },
			],
		);
		const md = seen.find((f) => f.path === "a.md")?.text ?? "";
		expect(
			Math.max(...md.split("\n").map((l) => l.length)),
		).toBeLessThanOrEqual(1000);
		expect(md).not.toMatch(/ {41}/);
		// One-line JSON must arrive whole to parse at all.
		expect(seen.find((f) => f.path === "a.json")?.text).toBe(long);
	});

	it("does not read an oversized file, and says so", () => {
		const dir = mkdtempSync(join(tmpdir(), "big-"));
		writeFileSync(join(dir, "TODO.md"), "x".repeat(3_000_000));
		const problems: PlanProblem[] = [];
		expect(readPlanFiles(dir, ["TODO.md"], problems)).toEqual([]);
		expect(problems[0]).toMatchObject({ path: "TODO.md" });
		rmSync(dir, { recursive: true, force: true });
	});
});

describe("linear span helpers", () => {
	it("leave unclosed markers as they are", () => {
		const open = "<!-- ".repeat(100_000);
		expect(stripSpans(`a<!--b-->c${open}`, "<!--", "-->")).toBe(`ac${open}`);
		expect(inner(open, "<!--", "-->")).toBeUndefined();
		expect(inner("x<n>y</n>", "<n>", "</n>")).toBe("y");
	});
});

describe("bounded work against a previous tree", () => {
	const rebuild = (next: () => PlanNode[]) => {
		const first = next();
		const ids = assignIds(first, []);
		const previous = (list: PlanNode[]): PreviousNode[] =>
			list.map((n) => ({
				id: ids.get(n) as string,
				title: n.title,
				children: previous(n.children ?? []),
			}));
		const again = next();
		const before = work.examined;
		const second = assignIds(again, previous(first));
		return { ids, second, examined: work.examined - before };
	};

	it("pairs same-titled siblings in one walk", () => {
		const r = rebuild(() => nodes(Array(5000).fill("same")));
		expect([...r.second.values()]).toEqual([...r.ids.values()]);
		expect(r.examined).toBeLessThan(10 * 5000);
	});

	it("pairs the same two tasks under thousands of parents in one walk", () => {
		const r = rebuild(() =>
			Array.from({ length: 3000 }, (_, i) => ({
				title: `file ${i}`,
				status: "x",
				children: nodes(["build", "test"]),
			})),
		);
		expect([...r.second.values()]).toEqual([...r.ids.values()]);
		expect(r.examined).toBeLessThan(10 * 9000);
	});
});
