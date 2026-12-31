import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runPlans } from "../../src/plans/cli";
import { followPlans } from "../../src/plans/follow";
import { readers } from "../../src/plans/readers/index";
import { createPlanSync } from "../../src/plans/watch";

let dir: string;
let said: string[];
const say = (line: unknown) => void said.push(String(line));
const put = (path: string, text: string) => {
	mkdirSync(dirname(join(dir, path)), { recursive: true });
	writeFileSync(join(dir, path), text);
};
const view = () => join(dir, ".roadraven", "plans.roadmap.json");
const HUGE = `- [ ] big\n${"x".repeat(2_600_000)}`;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "limits-"));
	said = [];
	vi.spyOn(console, "log").mockImplementation(say);
	vi.spyOn(console, "error").mockImplementation(say);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	process.exitCode = 0;
	rmSync(dir, { recursive: true, force: true });
});

describe("files and lines over the limits", () => {
	it("names an oversized only plan file and the limit", () => {
		put("TODO.md", HUGE);
		runPlans([dir, "--once"]);
		expect(said.join("\n")).toMatch(/TODO\.md.*2\.5 MB/);
	});

	it("keeps the last good tree when a file grows past the cap, and says so", () => {
		vi.useFakeTimers();
		put("TODO.md", "- [ ] one\n");
		const following = followPlans(dir, say);
		const before = readFileSync(view(), "utf-8");
		put("TODO.md", HUGE);
		vi.advanceTimersByTime(1000);
		following?.stop();
		expect(readFileSync(view(), "utf-8")).toBe(before);
		expect(said.join("\n")).toMatch(/TODO\.md.*2\.5 MB/);
	});

	it("says which file had a long line cut", () => {
		put("TODO.md", `- [ ] ${"long ".repeat(300)}\n`);
		const result = createPlanSync(dir, readers).sync();
		expect(result.problems).toEqual([
			expect.objectContaining({
				path: "TODO.md",
				message: expect.stringContaining("1,000 characters"),
			}),
		]);
		expect(result.written).toBe(true);
	});
});

describe("before the first task exists", () => {
	const EMPTY: [string, string][] = [
		["specs/001-a/tasks.md", "# Tasks\n\n## Phase 1: Setup\n"],
		[".taskmaster/tasks/tasks.json", '{"master":{"tasks":[]}}'],
		[".planning/ROADMAP.md", "# Roadmap\n"],
		["TODO.md", "# Later\n"],
	];

	it.each(EMPTY)("an empty %s gets no view", (path, text) => {
		put(path, text);
		createPlanSync(dir, readers).sync();
		expect(existsSync(view())).toBe(false);
	});

	it("serve starts following, and opens the view once there is a task", () => {
		vi.useFakeTimers();
		const open = vi.fn();
		const following = followPlans(dir, say, open);
		expect(following?.out).toBeUndefined();
		expect(existsSync(join(dir, ".roadraven"))).toBe(false);
		put("TODO.md", "- [ ] one\n");
		vi.advanceTimersByTime(6000);
		following?.stop();
		expect(existsSync(view())).toBe(true);
		expect(open).toHaveBeenCalledExactlyOnceWith(view());
	});

	it("plans keeps watching for it", () => {
		vi.useFakeTimers();
		runPlans([dir]);
		put("TODO.md", "- [ ] one\n");
		vi.advanceTimersByTime(6000);
		expect(existsSync(view())).toBe(true);
		vi.clearAllTimers();
	});
});
