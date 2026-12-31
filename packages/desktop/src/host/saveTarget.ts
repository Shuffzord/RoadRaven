import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { RoadmapSchemaSchema } from "../../../../packages/core/src/schema";

/**
 * Why `path` may not be written by Save As in browser mode, or null when it
 * may. A native save dialog asks before it overwrites; here nobody is asked
 * (an agent's path) or the dialog is a web page, so the host itself refuses
 * to replace anything that is not already a roadmap — a `package.json` named
 * by mistake stays intact.
 */
export function saveTargetProblem(path: string): string | null {
	if (!isAbsolute(path)) return "the path is not absolute";
	if (!path.toLowerCase().endsWith(".json")) {
		return "the file name must end in .json";
	}
	if (!existsSync(dirname(path))) return "the directory does not exist";
	if (!existsSync(path)) return null;
	try {
		if (!statSync(path).isFile()) return "the path is not a file";
		const parsed = RoadmapSchemaSchema.safeParse(
			JSON.parse(readFileSync(path, "utf-8")),
		);
		if (parsed.success) return null;
	} catch {
		// Unreadable or not JSON: not a roadmap either.
	}
	return "a file that is not a roadmap already exists there";
}
