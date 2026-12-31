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
 * The full path of a program named without a folder, from PATH only: Windows
 * looks in the working directory first. The name itself when there is none.
 */
export function findProgram(name: string): string {
	if (/[/\\]/.test(name)) return name;
	const endings =
		process.platform === "win32"
			? ["", ...(process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")]
			: [""];
	const candidates = pathDirs().flatMap((dir) =>
		endings.map((ending) => join(dir, name + ending)),
	);
	return candidates.find(isFile) ?? name;
}
