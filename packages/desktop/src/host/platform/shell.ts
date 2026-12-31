// Node twin of src/bun/platform/shell.ts for the browser-mode host (see
// ./dialogs.ts for how it is wired in).

import { statSync } from "node:fs";
import { dirname } from "node:path";
// Types only: the module itself loads Electrobun.
import type * as Desktop from "../../bun/platform/shell";
import { openInDefaultApp } from "../openBrowser";

/**
 * Reveals `path` in the OS file manager: a directory is opened, a file's
 * directory is opened (selecting the file itself would take a different
 * command on every platform). The callers have checked that `path` exists.
 */
export function showItemInFolder(path: string): { ok: boolean } {
	try {
		return openInDefaultApp(
			statSync(path).isDirectory() ? path : dirname(path),
		);
	} catch {
		return { ok: false };
	}
}

/** Opens `url` in the default browser; windowRpc has checked it is https. */
export function openExternal(url: string): { ok: boolean } {
	return openInDefaultApp(url);
}

// Checked against the module this file replaces (see ./dialogs.ts).
({ showItemInFolder, openExternal }) satisfies typeof Desktop;
