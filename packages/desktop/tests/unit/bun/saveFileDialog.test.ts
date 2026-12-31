// The macOS save dialog's AppleScript. Whether the dialog really opens and
// returns a path is checked on a Mac: scripts/macos/exercise.ts, "Save As".
import { describe, expect, it, vi } from "vitest";

vi.mock("bun", () => ({ spawn: vi.fn() }));

import { macSaveScript } from "../../../src/bun/saveFileDialog";

describe("macSaveScript", () => {
	it("passes the folder as an alias: AppleScript refuses a plain path", () => {
		expect(
			macSaveScript({
				title: "Save Roadmap",
				defaultPath: "/Users/jo/My plans",
				defaultName: "roadmap.json",
			}),
		).toContain(
			'choose file name with prompt "Save Roadmap" default name "roadmap.json" default location (POSIX file "/Users/jo/My plans" as alias)',
		);
	});

	it("escapes quotes and backslashes, so a name cannot end the string", () => {
		expect(macSaveScript({ defaultName: 'a"b\\c' })).toContain(
			'default name "a\\"b\\\\c"',
		);
	});

	it("treats only a cancel as a cancel", () => {
		expect(macSaveScript({})).toContain("on error number -128");
	});
});
