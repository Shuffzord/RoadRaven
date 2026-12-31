/**
 * Writing the view. A repo can commit `.roadraven` or the view itself as a
 * link, so nothing is written through one that leaves the folder.
 */
import {
	closeSync,
	constants,
	existsSync,
	lstatSync,
	openSync,
	realpathSync,
	writeFileSync,
} from "node:fs";
import { dirname, sep } from "node:path";

// Absent on Windows, where making a link needs rights a repo does not have.
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

const isLink = (path: string): boolean => {
	try {
		return lstatSync(path).isSymbolicLink();
	} catch {
		return false;
	}
};

/** The nearest ancestor of `path` that exists, as the file system sees it. */
function realFolder(path: string): string {
	let dir = dirname(path);
	while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
	return realpathSync(dir);
}

/** Throws when `out` is a link, or (with `root`) resolves outside `root`. */
export function assertSafeOutput(out: string, root: string | null): void {
	if (isLink(out)) throw new Error(`${out} is a link: not writing through it.`);
	if (root === null) return;
	const real = realpathSync(root);
	const folder = realFolder(out);
	if (folder !== real && !folder.startsWith(real + sep))
		throw new Error(`${out} leads out of ${root} through a link: not writing.`);
}

/** Write in place (the app watches this very file), never through a link. */
export function writeInPlace(out: string, text: string): void {
	const file = openSync(
		out,
		constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | NO_FOLLOW,
		0o644,
	);
	try {
		writeFileSync(file, text);
	} finally {
		closeSync(file);
	}
}
