/** Find a repo's plan files. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PlanFile, PlanProblem, PlanReader } from "./types";

const SKIPPED_DIRS = new Set([
	".git",
	".roadraven",
	"node_modules",
	"vendor",
	"dist",
	"build",
	"target",
	".venv",
	"venv",
	"__pycache__",
]);
// A BMad program keeps its tickets seven folders under the project's own.
const MAX_DEPTH = 12;
// The largest real plan file seen is 1.4 MB.
const MAX_BYTES = 2_500_000;

function walk(root: string, dir: string, depth: number, out: string[]): void {
	let entries: import("node:fs").Dirent[];
	try {
		entries = readdirSync(join(root, dir), { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		const path = dir ? `${dir}/${entry.name}` : entry.name;
		if (entry.isDirectory()) {
			if (depth < MAX_DEPTH && !SKIPPED_DIRS.has(entry.name))
				walk(root, path, depth + 1, out);
		} else if (entry.isFile()) out.push(path);
	}
}

/** Repo-relative paths that some reader claims. */
export function findPlanFiles(
	root: string,
	readers: readonly PlanReader[],
): string[] {
	const all: string[] = [];
	walk(root, "", 0, all);
	return all.filter((p) => readers.some((r) => r.matches(p))).sort();
}

export function readPlanFiles(
	root: string,
	paths: string[],
	problems: PlanProblem[] = [],
): PlanFile[] {
	const files: PlanFile[] = [];
	for (const path of paths) {
		try {
			const full = join(root, path);
			if (statSync(full).size > MAX_BYTES) {
				problems.push({ path, message: "over 2.5 MB: not read" });
				continue;
			}
			const text = readFileSync(full, "utf-8").replace(/^\uFEFF/, "");
			files.push({ path, text });
		} catch (err) {
			// Deleted or being replaced: the next look sees it. Anything else,
			// such as a file that may not be opened, is said.
			const { code } = err as NodeJS.ErrnoException;
			if (code !== "ENOENT")
				problems.push({ path, message: `cannot be read (${code})` });
		}
	}
	return files;
}
