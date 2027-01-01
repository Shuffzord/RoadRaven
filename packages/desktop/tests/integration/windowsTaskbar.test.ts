import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe.skipIf(process.platform !== "win32")(
	"Windows taskbar native properties",
	() => {
		it("round-trips relaunch properties through a hidden disposable HWND", () => {
			const result = spawnSync(
				"bun",
				["run", resolve(__dirname, "../fixtures/windows-taskbar-probe.ts")],
				{
					encoding: "utf8",
					timeout: 30_000,
					windowsHide: true,
				},
			);
			expect(result.status, `${result.error ?? ""}\n${result.stderr}`).toBe(0);
			expect(result.stdout).toContain(
				"Windows taskbar property round-trip passed",
			);
		});
	},
);
