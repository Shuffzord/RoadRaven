// Node twin of src/bun/platform/dialogs.ts for the browser-mode host: the
// host bundle resolves that module to this file (vite.host.config.ts), so
// the shared RPC handlers (dialogRpc, fileRpc, setupRpc) run unchanged.
// There is no OS dialog here; ../dialogRequester.ts says who answers instead.

import { homedir } from "node:os";
import { getLogger } from "@logtape/logtape";
// Types only: the module itself loads Electrobun.
import type * as Desktop from "../../bun/platform/dialogs";
import { currentDialogRequester } from "../dialogRequester";
import { saveTargetProblem } from "../saveTarget";
import { canonicalPath } from "../security";

const log = getLogger(["roadraven", "host", "dialogs"]);

/** How often a tab is asked again after picking a path that is refused. */
const MAX_SAVE_ATTEMPTS = 3;

/**
 * The shared handlers name the home directory when they have no better
 * starting point. A tab's dialog has one — the workspace directory — and
 * uses it when no directory is given.
 */
function startingDir(dir: string | undefined): string | undefined {
	return dir === homedir() ? undefined : dir;
}

/** The tab's path dialog picks files only. */
export const canPickFolders: boolean = false;

/** The "open" picker: shown by the requesting tab, otherwise a cancel. */
export async function openFileDialog(
	opts: Desktop.OpenFileDialogOptions,
): Promise<string[]> {
	const requester = currentDialogRequester();
	if (requester?.kind !== "tab") return [];
	const path = await requester.pickPath({
		mode: "open",
		title: "Open",
		defaultPath: startingDir(opts.startingFolder),
		extensions: opts.allowedFileTypes?.split(","),
	});
	return path ? [path] : [];
}

/**
 * The yes / no question: asked in the requesting tab. With nobody to ask, and
 * for an agent above all, the answer is no.
 */
export async function confirmDialog(
	opts: Parameters<typeof Desktop.confirmDialog>[0],
): Promise<boolean> {
	const requester = currentDialogRequester();
	if (requester?.kind !== "tab" || !requester.confirm) return false;
	return requester.confirm(opts);
}

/**
 * The "save as" picker. A tab's request is answered by that tab; an agent's
 * saveFileAs by the path it passed (already inside the permitted directory:
 * agentRequestHandler's path gate ran first). Either way the path must pass
 * saveTargetProblem. With nobody to ask it is a cancel.
 */
export async function openSaveDialog(
	opts: Desktop.SaveDialogOptions,
): Promise<string | null> {
	const requester = currentDialogRequester();
	if (!requester) return null;

	if (requester.kind === "agent") {
		const problem = saveTargetProblem(requester.path);
		if (problem) {
			requester.refusal = problem;
			log.warn`saveFileAs: refused ${requester.path}: ${problem}`;
			return null;
		}
		return requester.path;
	}

	let title = opts.title;
	for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
		const path = await requester.pickPath({
			mode: "save",
			title,
			defaultPath: startingDir(opts.defaultPath),
			defaultName: opts.defaultName,
			extensions: opts.filters.flatMap((f) => f.extensions),
		});
		if (!path) return null;
		const problem = saveTargetProblem(path);
		// Canonical, like every path the host opens (../security.ts).
		if (!problem) return canonicalPath(path, process.cwd());
		log.warn`saveFileAs: refused ${path}: ${problem}`;
		// The dialog title is the one place the tab shows this text.
		title = `${opts.title} — ${problem}, pick another`;
	}
	return null;
}

// The swap is by path, so nothing else compares this file with the module it
// replaces: every export of that module has to be here, with a signature its
// callers can use.
({
	canPickFolders,
	openFileDialog,
	confirmDialog,
	openSaveDialog,
}) satisfies typeof Desktop;
