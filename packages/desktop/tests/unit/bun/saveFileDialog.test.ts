// The macOS save dialog's script. Whether the dialog opens, takes the keyboard
// and returns a path is checked on a Mac: scripts/macos/exercise.ts, "Save As".
import { describe, expect, it, vi } from "vitest";

vi.mock("bun", () => ({ spawn: vi.fn() }));

import { macSaveScript } from "../../../src/bun/saveFileDialog";

/** Runs the script against a fake AppKit; returns the panel and the answer. */
function runScript(script: string, button: number) {
	const panel: Record<string, unknown> = {
		runModal: button,
		URL: { path: { js: "/chosen.json" } },
	};
	const menu = { addItem: vi.fn(), itemAtIndex: () => ({}) };
	const edit = { addItemWithTitleActionKeyEquivalent: vi.fn() };
	const $ = Object.assign((value: unknown) => value, {
		NSMenu: { alloc: { init: menu, initWithTitle: () => edit } },
		NSMenuItem: { alloc: { init: {} } },
		NSApplication: {
			sharedApplication: {
				setActivationPolicy: vi.fn(),
				activateIgnoringOtherApps: vi.fn(),
			},
		},
		NSSavePanel: { savePanel: panel },
		NSURL: { fileURLWithPath: (path: string) => `url:${path}` },
	});
	const lines = script.split("\n");
	const body = [...lines.slice(0, -1), `return ${lines.at(-1)}`].join("\n");
	const answer = new Function("ObjC", "$", body)({ import: vi.fn() }, $);
	return { panel, answer, edit };
}

describe("macSaveScript", () => {
	it("opens the panel in the folder, with the name and the file type", () => {
		const { panel, answer } = runScript(
			macSaveScript({
				title: "Save Roadmap",
				defaultPath: "/Users/jo/My plans",
				defaultName: "roadmap.json",
				filters: [{ name: "JSON", extensions: ["json"] }],
			}),
			1,
		);
		expect(panel).toMatchObject({
			message: "Save Roadmap",
			directoryURL: "url:/Users/jo/My plans",
			nameFieldStringValue: "roadmap.json",
			allowedFileTypes: ["json"],
		});
		expect(answer).toBe("/chosen.json");
	});

	it("answers an empty string on Cancel", () => {
		expect(runScript(macSaveScript({}), 0).answer).toBe("");
	});

	it("keeps quotes, backslashes and newlines in a name", () => {
		const defaultName = 'a"b\\c\n`${d}`';
		const { panel } = runScript(macSaveScript({ defaultName }), 1);
		expect(panel.nameFieldStringValue).toBe(defaultName);
	});

	it("gives the name field its Cmd+X, C, V and A", () => {
		const { edit } = runScript(macSaveScript({}), 0);
		expect(edit.addItemWithTitleActionKeyEquivalent.mock.calls).toEqual([
			["Cut", "cut:", "x"],
			["Copy", "copy:", "c"],
			["Paste", "paste:", "v"],
			["Select All", "selectAll:", "a"],
		]);
	});
});
