// "Save a file to send": a copy is written where the user picks, and the open
// roadmap stays the open one, with its files as they are.
import {
	linkSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const dialog = vi.hoisted(() => ({ path: null as string | null }));
vi.mock("../../../src/bun/platform/dialogs", () => ({
	openSaveDialog: async () => dialog.path,
}));

import { createDialogRpcHandlers } from "../../../src/bun/rpc/dialogRpc";
import {
	clearCachedMainPath,
	getCachedMainPath,
	setCachedMainPath,
} from "../../../src/bun/saveFile";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "rr-copy-"));
});
afterEach(() => {
	clearCachedMainPath();
	rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});
const save = (json = "{}") =>
	createDialogRpcHandlers().saveCopy({ json, defaultName: "roadmap.json" });

it("writes the copy and leaves the open roadmap open", async () => {
	const open = join(dir, "plan.json");
	setCachedMainPath(open);
	dialog.path = join(dir, "copy.json");
	expect(await save('{"a":1}')).toEqual({ path: dialog.path });
	expect(readFileSync(dialog.path, "utf8")).toBe('{"a":1}');
	expect(getCachedMainPath()).toBe(open);
});

it("does not write over the open roadmap", async () => {
	const open = join(dir, "plan.json");
	writeFileSync(open, "whole");
	setCachedMainPath(open);
	dialog.path = open;
	expect(await save()).toEqual({
		path: null,
		problem: "That is the open roadmap. Pick another name.",
	});
	expect(readFileSync(open, "utf8")).toBe("whole");
});

it("knows the open roadmap under another name", async () => {
	// As a linked folder, or other capitals on Windows and a Mac, would give it.
	// A hard link stands in for them: Windows lets anyone make one.
	const open = join(dir, "plan.json");
	writeFileSync(open, "whole");
	linkSync(open, join(dir, "other.json"));
	setCachedMainPath(open);
	dialog.path = join(dir, "other.json");
	expect((await save()).problem).toMatch(/open roadmap/);
	expect(readFileSync(open, "utf8")).toBe("whole");
});

it("says nothing when the dialog is cancelled, and why when it fails", async () => {
	dialog.path = null;
	expect(await save()).toEqual({ path: null });
	dialog.path = join(dir, "no-such-folder", "copy.json");
	expect((await save()).problem).toMatch(/could not be written/);
});
