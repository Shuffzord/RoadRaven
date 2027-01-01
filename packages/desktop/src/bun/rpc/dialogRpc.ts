import { statSync } from "node:fs";
import { resolve } from "node:path";
import type { RoadmapRPCType } from "../../../../../shared/types.ts";
import { atomicWrite } from "../atomicWrite";
import { bunLogger } from "../logging";
import { openFileDialog, openSaveDialog } from "../platform/dialogs";
import { getOwnership } from "../refMap";
import { getCachedMainPath } from "../saveFile";

type BunRequests = RoadmapRPCType["bun"]["requests"];
type RpcHandler<K extends keyof BunRequests> = (
	params: BunRequests[K]["params"],
) => BunRequests[K]["response"] | Promise<BunRequests[K]["response"]>;

/**
 * Pop the native "save as" dialog and return the chosen absolute path, or
 * null if the user cancelled / the dialog failed. Used by the saveFileAs RPC
 * handler in ./fileRpc.ts (EDIT-17 File>New flow) — dialog interaction is
 * split out here so saveFileAs itself only has to handle the outcome.
 */
export async function pickSaveFilePath(
	defaults: { defaultPath?: string; defaultName?: string } = {},
): Promise<string | null> {
	const { homedir } = await import("node:os");
	return openSaveDialog({
		title: "Save Roadmap",
		defaultPath: defaults.defaultPath ?? homedir(),
		defaultName: defaults.defaultName ?? "roadmap.json",
		filters: [{ name: "JSON", extensions: ["json"] }],
	});
}

/** One file under two names: a link, or capitals where they do not count. */
function isSameFile(a: string, b: string): boolean {
	if (resolve(a) === resolve(b)) return true;
	const options = { bigint: true, throwIfNoEntry: false } as const;
	const [one, other] = [statSync(a, options), statSync(b, options)];
	return !!one && one.ino === other?.ino && one.dev === other.dev;
}

/** The open roadmap's file, or one of the files it is split over. */
function isOpenRoadmap(path: string): boolean {
	const own = [getCachedMainPath(), ...getOwnership().values()];
	return own.some((file) => file && isSameFile(file, path));
}

export function createDialogRpcHandlers(): {
	openFilePicker: RpcHandler<"openFilePicker">;
	saveCopy: RpcHandler<"saveCopy">;
} {
	return {
		// openFilePicker handler (Electrobun native dialog)
		openFilePicker: async () => {
			try {
				const { homedir } = await import("node:os");
				const paths = await openFileDialog({
					startingFolder: homedir(),
					allowedFileTypes: "json",
					canChooseFiles: true,
					canChooseDirectory: false,
					allowsMultipleSelection: false,
				});
				return paths?.[0] ?? "";
			} catch (err) {
				bunLogger.error`openFileDialog failed: ${String(err)}`;
				return "";
			}
		},

		saveCopy: async ({ json, defaultName }) => {
			const path = await pickSaveFilePath({ defaultName });
			if (!path) return { path: null };
			try {
				if (isOpenRoadmap(path)) {
					const problem = "That is the open roadmap. Pick another name.";
					return { path: null, problem };
				}
				await atomicWrite(path, json);
				return { path };
			} catch (err) {
				bunLogger.error`saveCopy failed: ${String(err)}`;
				return { path: null, problem: "The file could not be written there." };
			}
		},
	};
}
