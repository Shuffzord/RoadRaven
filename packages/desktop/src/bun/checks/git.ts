// Read-only git for node checks (docs/node-proof.md, rule 5).
import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, findProgram } from "./programs";

const TIMEOUT_MS = 30_000;

// Nothing a repository's own config names may start: no hooks, no fsmonitor.
const SAFE = [
	"--no-optional-locks",
	"--no-pager",
	"-c",
	"core.fsmonitor=false",
	"-c",
	"core.hooksPath=/dev/null",
];
/** For diffs: no external diff program and no textconv filter. */
const PLAIN_DIFF = ["--no-ext-diff", "--no-textconv"];

/** Output of a finished program; code -1 when it could not run or timed out. */
export function capture(
	bin: string,
	args: string[],
	cwd: string,
): Promise<{ code: number; out: string }> {
	return new Promise((resolve) => {
		const child = spawn(findProgram(bin), args, {
			cwd,
			env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
			stdio: ["ignore", "pipe", "ignore"],
			timeout: TIMEOUT_MS,
			windowsHide: true,
		});
		const chunks: Buffer[] = [];
		child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.on("error", () => resolve({ code: -1, out: "" }));
		child.on("close", (code) =>
			resolve({ code: code ?? -1, out: Buffer.concat(chunks).toString() }),
		);
	});
}

const git = (cwd: string, ...args: string[]) =>
	capture("git", [...SAFE, ...args], cwd);

export interface Worktree {
	path: string;
	head: string;
	branch?: string;
}

export interface Repository {
	/** The shared git folder: one per repository, whatever the worktree. */
	id: string;
	/** The worktree the looked-up folder is in. */
	home: Worktree;
	worktrees: Worktree[];
}

function real(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

function parseWorktrees(out: string): Worktree[] {
	return out
		.split("\0\0")
		.map((entry) => {
			const fields = new Map(
				entry.split("\0").map((line): [string, string] => {
					const cut = line.indexOf(" ");
					return cut < 0
						? [line, ""]
						: [line.slice(0, cut), line.slice(cut + 1)];
				}),
			);
			return {
				path: real(fields.get("worktree") ?? ""),
				head: fields.get("HEAD") ?? "",
				branch: fields.get("branch")?.replace("refs/heads/", ""),
			};
		})
		.filter((tree) => tree.path !== "" && /[1-9a-f]/.test(tree.head));
}

/**
 * The repository `folder` is in. Null outside one, and for a folder whose
 * `.git` points at a repository that does not list it as a worktree: that
 * folder would borrow the repository's approvals.
 */
export async function findRepository(
	folder: string,
): Promise<Repository | null> {
	const [where, list] = await Promise.all([
		git(
			folder,
			"rev-parse",
			"--path-format=absolute",
			"--git-common-dir",
			"--show-toplevel",
		),
		git(folder, "worktree", "list", "--porcelain", "-z"),
	]);
	if (where.code !== 0 || list.code !== 0) return null;
	const [id, top] = where.out.trimEnd().split("\n").map(real);
	const worktrees = parseWorktrees(list.out);
	const home = worktrees.find((tree) => tree.path === top);
	return home ? { id, home, worktrees } : null;
}

export async function branchExists(cwd: string, branch: string) {
	const ref = `refs/heads/${branch}`;
	return (await git(cwd, "show-ref", "--verify", "--quiet", ref)).code === 0;
}

/** Whether `commit` (a hash or a ref) is `head` or one of its ancestors. */
export async function isAncestor(cwd: string, commit: string, head: string) {
	const args = ["merge-base", "--is-ancestor", "--end-of-options"];
	return (await git(cwd, ...args, commit, head)).code === 0;
}

const glob = (pattern: string) => `:(top,glob)${pattern}`;

const exceptPaths = (paths: string[]) =>
	paths.map((path) => `:(exclude,top,literal)${path}`);

/** Whether any tracked file matches `pattern`. */
export async function matchesAny(cwd: string, pattern: string) {
	const { out } = await git(cwd, "ls-files", "-z", "--", glob(pattern));
	return out !== "";
}

/** Whether two commits hold the same project, `ignored` paths aside. */
export async function sameContent(
	cwd: string,
	a: string,
	b: string,
	ignored: string[],
): Promise<boolean> {
	if (a === b) return true;
	const range = ["--quiet", a, b, "--", ":/", ...exceptPaths(ignored)];
	return (await git(cwd, "diff", ...PLAIN_DIFF, ...range)).code === 0;
}

/** Files matching `pattern` that changed between two commits; null = git failed. */
export async function changedFiles(
	cwd: string,
	from: string,
	to: string,
	pattern: string,
): Promise<string[] | null> {
	const { code, out } = await git(
		cwd,
		"diff",
		...PLAIN_DIFF,
		"--no-renames",
		"--name-only",
		"-z",
		from,
		to,
		"--",
		glob(pattern),
	);
	return code === 0 ? out.split("\0").filter(Boolean) : null;
}

/**
 * Tracked files git was told not to look at: assume-unchanged ones, and
 * skip-worktree ones that are there anyway (a sparse checkout leaves them out).
 * Null = git failed.
 */
async function hiddenFiles(cwd: string): Promise<string[] | null> {
	const { code, out } = await git(cwd, "ls-files", "-v", "-z", ":/");
	if (code !== 0) return null;
	return out
		.split("\0")
		.filter(
			(line) =>
				/^[a-z] /.test(line) ||
				(line.startsWith("S ") && existsSync(join(cwd, line.slice(2)))),
		)
		.map((line) => line.slice(2));
}

export interface Snapshot {
	head: string;
	/** Paths that differ from `head`, `ignored` ones aside. */
	dirty: string[];
}

/** The commit a worktree is at and what in it is not committed; null = git failed. */
export async function snapshot(
	cwd: string,
	ignored: string[],
): Promise<Snapshot | null> {
	const [head, status, hidden] = await Promise.all([
		git(cwd, "rev-parse", "--verify", "HEAD"),
		git(
			cwd,
			"status",
			"--porcelain=v1",
			"-z",
			"--no-renames",
			"--untracked-files=all",
			"--ignore-submodules=none",
			"--",
			":/",
			...exceptPaths(ignored),
		),
		hiddenFiles(cwd),
	]);
	if (head.code !== 0 || status.code !== 0 || !hidden) return null;
	const changed = status.out.split("\0").filter(Boolean);
	return {
		head: head.out.trim(),
		dirty: [...changed.map((line) => line.slice(3)), ...hidden],
	};
}

/** "owner/name" of the origin remote on GitHub, lower case. */
export async function originRepo(cwd: string): Promise<string | undefined> {
	const { out } = await git(cwd, "remote", "get-url", "origin");
	return /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?\s*$/i
		.exec(out)?.[1]
		.toLowerCase();
}
