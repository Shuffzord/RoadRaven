// How node checks start programs (docs/node-proof.md, rule 4): a project folder
// must not decide which program or library a name means.
import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

// git's variables would point git elsewhere. The app's launcher preloads its
// own libraries by relative path, which a project folder could answer.
const DROPPED = /^(GIT_|LD_|DYLD_)/i;

// npx and `bun run` put the project's own node_modules/.bin on the PATH of
// what they start, and with that of the app in browser mode.
const FROM_A_PROJECT = /[/\\]node_modules[/\\]\.bin([/\\]|$)/;

const pathDirs = () =>
	(process.env.PATH ?? "")
		.split(delimiter)
		.filter((dir) => isAbsolute(dir) && !FROM_A_PROJECT.test(dir));

/** The app's environment, safe to start a program with in a project folder. */
export function cleanEnv(): NodeJS.ProcessEnv {
	const kept = Object.entries(process.env).filter(
		([key]) => !DROPPED.test(key) && key.toUpperCase() !== "PATH",
	);
	return { ...Object.fromEntries(kept), PATH: pathDirs().join(delimiter) };
}

function isFile(path: string): boolean {
	return existsSync(path) && statSync(path).isFile();
}

/**
 * The file names a program can have. On Windows npm lies next to npm.cmd, and
 * the one without an ending is a script for another system.
 */
export function fileNames(
	name: string,
	platform: NodeJS.Platform = process.platform,
	endings = (process.env.PATHEXT || ".EXE;.CMD;.BAT").toLowerCase().split(";"),
): string[] {
	if (platform !== "win32" || endings.some((e) => e && name.endsWith(e)))
		return [name];
	return endings.map((ending) => name + ending);
}

/**
 * The full path of a program named without a folder, from PATH only: Windows
 * itself looks in the working directory first. Null when there is none.
 */
export function findProgram(name: string): string | null {
	if (/[/\\]/.test(name)) return name;
	const names = fileNames(name);
	const candidates = pathDirs().flatMap((dir) =>
		names.map((file) => join(dir, file)),
	);
	return candidates.find(isFile) ?? null;
}

/** A program that comes with Windows, by its full path for the same reason. */
export const windowsProgram = (file: string) =>
	`${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\${file}`;
