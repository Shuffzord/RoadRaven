import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/plans/files", async (original) => {
	const real = await original<typeof import("../../src/plans/files")>();
	return {
		...real,
		readPlanFiles: (...args: Parameters<typeof real.readPlanFiles>) => {
			reads.count++;
			return real.readPlanFiles(...args);
		},
	};
});

import { runPlans } from "../../src/plans/cli";
import { followPlans } from "../../src/plans/follow";
import { readers } from "../../src/plans/readers/index";
import { createPlanSync } from "../../src/plans/watch";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cmd-"));
	vi.spyOn(console, "log").mockImplementation(() => undefined);
	vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	process.exitCode = 0;
	rmSync(dir, { recursive: true, force: true });
});

describe("a plan-named file with no task in it", () => {
	it("gets no view and no folder", () => {
		mkdirSync(join(dir, "docs"));
		writeFileSync(
			join(dir, "docs", "plan-readers.md"),
			"# Plan readers\n\nProse.\n",
		);
		writeFileSync(join(dir, "TODO.md"), "# Later\n\nNothing yet.\n");
		const following = followPlans(dir, vi.fn());
		following?.stop();
		expect(following?.out).toBeUndefined();
		runPlans([dir, "--once"]);
		expect(existsSync(join(dir, ".roadraven"))).toBe(false);
	});
});

describe("plans command line", () => {
	beforeEach(() => writeFileSync(join(dir, "TODO.md"), "- [ ] one\n"));

	it("--help and an unknown option write nothing", () => {
		for (const args of [
			[dir, "--help"],
			[dir, "-h"],
			[dir, "--onec"],
		])
			runPlans(args);
		expect(existsSync(join(dir, ".roadraven"))).toBe(false);
	});

	it("--out never replaces a file that is not a roadmap", () => {
		runPlans([dir, "--once", "--out", join(dir, "TODO.md")]);
		expect(readFileSync(join(dir, "TODO.md"), "utf-8")).toBe("- [ ] one\n");
		expect(process.exitCode).toBe(1);
	});
});

describe("watching quietly", () => {
	beforeEach(() => writeFileSync(join(dir, "TODO.md"), "- [ ] one\n"));

	it("does not re-read unchanged files", () => {
		vi.useFakeTimers();
		const sync = createPlanSync(dir, readers);
		sync.sync();
		const watching = sync.watch(vi.fn());
		reads.count = 0;
		vi.advanceTimersByTime(16_000);
		watching.stop();
		expect(reads.count).toBe(0);
	});

	it("waits before retrying a write that keeps failing", () => {
		vi.useFakeTimers();
		const sync = createPlanSync(dir, readers);
		const watching = sync.watch(vi.fn());
		// A directory where the view goes: every write fails.
		mkdirSync(sync.out, { recursive: true });
		writeFileSync(join(dir, "TODO.md"), "- [ ] one\n- [ ] two\n");
		vi.advanceTimersByTime(3000);
		watching.stop();
		expect(vi.mocked(console.error).mock.calls.length).toBeLessThanOrEqual(2);
	});
});

describe("a roadmap of the person's own where the view would go", () => {
	const OWN = '{"version":"1.0","title":"mine","statusConfig":[],"nodes":[]}';
	beforeEach(() => writeFileSync(join(dir, "TODO.md"), "- [ ] one\n"));

	it("is never replaced, at the default path or one named by --out", () => {
		mkdirSync(join(dir, ".roadraven"));
		const usual = join(dir, ".roadraven", "plans.roadmap.json");
		const named = join(dir, "mine.roadmap.json");
		for (const path of [usual, named]) writeFileSync(path, OWN);
		runPlans([dir, "--once"]);
		runPlans([dir, "--once", "--out", named]);
		expect(followPlans(dir, vi.fn())).toBeNull();
		for (const path of [usual, named])
			expect(readFileSync(path, "utf-8")).toBe(OWN);
	});

	it("is not replaced while watching either", () => {
		vi.useFakeTimers();
		const sync = createPlanSync(dir, readers);
		sync.sync();
		const watching = sync.watch(vi.fn());
		writeFileSync(sync.out, OWN);
		writeFileSync(join(dir, "TODO.md"), "- [ ] one\n- [ ] two\n");
		vi.advanceTimersByTime(3000);
		watching.stop();
		expect(readFileSync(sync.out, "utf-8")).toBe(OWN);
	});
});
