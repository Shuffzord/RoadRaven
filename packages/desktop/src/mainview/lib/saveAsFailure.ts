import type { RoadmapRPCType } from "../../../../../shared/types";
import { useToastStore } from "../store/toastStore";

type SaveAsResponse =
	RoadmapRPCType["bun"]["requests"]["saveFileAs"]["response"];

/** Says so when the chosen file could not be written. A cancel stays silent. */
export function reportFailedSaveAs(result: SaveAsResponse | undefined): void {
	if (!result?.failedPath) return;
	useToastStore.getState().pushToast({
		type: "file_error",
		source: "file",
		detail: `Could not save to ${result.failedPath}. Your work is still open: choose another folder.`,
	});
}
