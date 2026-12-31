import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followPlans } from "../../src/plans/follow";
import { parseCli } from "../../src/serve";

describe("serve in a folder with another tool's plan files", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "follow-"));
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("writes the view and says where it is", () => {
		writeFileSync(join(dir, "TODO.md"), "- [ ] one\n");
		const say = vi.fn();
		const following = followPlans(dir, say);
		following?.stop();
		expect(following?.out).toBe(join(dir, ".roadraven", "plans.roadmap.json"));
		expect(existsSync(following?.out ?? "")).toBe(true);
		expect(say).toHaveBeenCalledWith(expect.stringContaining("1 plan files"));
	});

	it("leaves a folder without plan files untouched", () => {
		writeFileSync(join(dir, "README.md"), "# hello\n");
		const following = followPlans(dir, vi.fn());
		following?.stop();
		expect(following?.out).toBeUndefined();
		expect(followPlans(null, vi.fn())).toBeNull();
		expect(existsSync(join(dir, ".roadraven"))).toBe(false);
	});

	it("takes plans as a command, in a terminal too", () => {
		expect(
			parseCli(["plans", "x", "--once"], {
				stdinIsTty: true,
				hostShipped: true,
			}),
		).toEqual({ mode: "plans", args: ["x", "--once"] });
	});
});
