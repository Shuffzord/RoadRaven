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
	// Nor may it make git overlook a changed file.
	"-c",
	"core.trustctime=true",
	"-c",
	"core.checkStat=default",
];
/** For diffs: no external program, and submodules whatever the config says. */
const PLAIN_DIFF = [
	"--no-ext-diff",
	"--no-textconv",
	"--ignore-submodules=none",
];

/** The programs at work, each until it has ended. */
const reading = new Set<Promise<unknown>>();
let stopped = false;

/** A browser-mode host stops: starts no more, and waits for those at work. */
export async function stopReading(waitMs: number): Promise<void> {
	stopped = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise((resolve) => {
		timer = setTimeout(resolve, waitMs);
	});
	await Promise.race([Promise.all(reading), late]);
	clearTimeout(timer);
}

/** An app or a browser-mode host has started. */
export function allowReading(): void {
	stopped = false;
}

/** Output of a finished program; code -1 when it could not run or timed out. */
export function capture(
	bin: string,
	args: string[],
	cwd: string,
	extraEnv: Record<string, string> = {},
): Promise<{ code: number; out: string }> {
	const program = findProgram(bin);
	if (!program || stopped) return Promise.resolve({ code: -1, out: "" });
	const answer = new Promise<{ code: number; out: string }>((resolve) => {
		const child = spawn(program, args, {
			cwd,
			env: {
				...cleanEnv(),
				GIT_TERMINAL_PROMPT: "0",
				GIT_NO_LAZY_FETCH: "1",
				GIT_NO_REPLACE_OBJECTS: "1",
				...extraEnv,
			},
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
	reading.add(answer);
	void answer.then(() => reading.delete(answer));
	return answer;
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

/** As the file system has it: on Windows without 8.3 short names, as git says. */
export function real(path: string): string {
	try {
		return realpathSync.native(path);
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

/**
 * A branch name as a full ref: "origin/main" is the remote's branch even when
 * there is a local branch of that name. Undefined when there is no such branch.
 */
export async function branchRef(
	cwd: string,
	branch: string,
	places = ["refs/remotes/", "refs/heads/"],
): Promise<string | undefined> {
	for (const place of places) {
		const ref = place + branch;
		const { code } = await git(cwd, "show-ref", "--verify", "--quiet", ref);
		if (code === 0) return ref;
	}
	return undefined;
}

/**
 * Answers about two commits, which never change, by the question. Kept: the
 * cards ask again every few seconds.
 */
const known = new Map<string, Promise<boolean>>();
const MOST_KNOWN = 5000;
const HASH = /^[0-9a-f]{40,64}$/;

function remembered(
	question: string[],
	commits: string[],
	ask: () => Promise<{ code: number }>,
): Promise<boolean> {
	const key = [...question, ...commits].join("\0");
	const before = known.get(key);
	if (before) return before;
	const answer = ask().then(({ code }) => {
		// 0 is yes and 1 is no; anything else is git failing this time.
		if (code !== 0 && code !== 1) known.delete(key);
		return code === 0;
	});
	if (known.size >= MOST_KNOWN) known.clear();
	if (commits.every((commit) => HASH.test(commit))) known.set(key, answer);
	return answer;
}

/** Whether `commit` (a hash or a ref) is `head` or one of its ancestors. */
export function isAncestor(
	cwd: string,
	commit: string,
	head: string,
): Promise<boolean> {
	const args = ["merge-base", "--is-ancestor", "--end-of-options"];
	return remembered(["ancestor", cwd], [commit, head], () =>
		git(cwd, ...args, commit, head),
	);
}

const glob = (pattern: string) => `:(top,glob)${pattern}`;

const exceptPaths = (paths: string[]) =>
	paths.map((path) => `:(exclude,top,literal)${path}`);

/** Filters (clean, smudge) that a repository or a submodule itself defines. */
async function ownFilters(cwd: string): Promise<string[]> {
	const [config, files] = await Promise.all([
		git(cwd, "config", "-z", "--show-scope", "--get-regexp", "^filter\\."),
		git(cwd, "ls-files", "-s", "-z"),
	]);
	const names = config.out.split("\0").flatMap((field, i, fields) => {
		// Pairs of scope and "filter.<name>.<key>\n<value>".
		const own = i % 2 === 1 && /^(local|worktree)$/.test(fields[i - 1]);
		return (own && /^filter\.(.*)\./.exec(field.split("\n", 1)[0])?.[1]) || [];
	});
	const submodules = files.out
		.split("\0")
		.filter((line) => line.startsWith("160000 "))
		.map((line) => join(cwd, line.slice(line.indexOf("\t") + 1)))
		.filter((path) => existsSync(join(path, ".git")));
	const below = await Promise.all(submodules.map(ownFilters));
	return [...names, ...below.flat()];
}

/**
 * `git status` runs the clean filter of a file it is unsure about. One that
 * the user set up (git lfs) may; one that came with the repository may not,
 * and is switched off here, for the submodules too.
 */
async function withoutOwnFilters(cwd: string): Promise<Record<string, string>> {
	const names = [...new Set(await ownFilters(cwd))];
	const settings = names.flatMap((name) => [
		[`filter.${name}.clean`, ""],
		[`filter.${name}.smudge`, ""],
		[`filter.${name}.process`, ""],
		[`filter.${name}.required`, "false"],
	]);
	return Object.fromEntries([
		["GIT_CONFIG_COUNT", String(settings.length)],
		...settings.flatMap(([key, value], i) => [
			[`GIT_CONFIG_KEY_${i}`, key],
			[`GIT_CONFIG_VALUE_${i}`, value],
		]),
	]);
}

/** Whether tracked files match `pattern` and all of them are checked out. */
export async function hasAll(cwd: string, pattern: string): Promise<boolean> {
	const { out } = await git(cwd, "ls-files", "-v", "-z", "--", glob(pattern));
	return out !== "" && !out.split("\0").some((line) => line.startsWith("S "));
}

/** Whether two commits hold the same project, `ignored` paths aside. */
export function sameContent(
	cwd: string,
	a: string,
	b: string,
	ignored: string[],
): Promise<boolean> {
	if (a === b) return Promise.resolve(true);
	const range = ["--quiet", a, b, "--", ":/", ...exceptPaths(ignored)];
	return remembered(["same", cwd, ...ignored], [a, b], () =>
		git(cwd, "diff", ...PLAIN_DIFF, ...range),
	);
}

/**
 * Files matching `pattern` that changed between two commits; null = git failed.
 * `known` leaves out those that were not there at `from`.
 */
export async function changedFiles(
	cwd: string,
	from: string,
	to: string,
	pattern: string,
	known = false,
): Promise<string[] | null> {
	const { code, out } = await git(
		cwd,
		"diff",
		...PLAIN_DIFF,
		"--no-renames",
		"--name-only",
		...(known ? ["--diff-filter=a"] : []),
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
 * skip-worktree ones. A sparse checkout is made of the latter, so there only
 * those that are present anyway count. Null = git failed.
 */
async function hiddenFiles(cwd: string): Promise<string[] | null> {
	const [list, sparse] = await Promise.all([
		git(cwd, "ls-files", "-v", "-z", ":/"),
		git(cwd, "config", "--type=bool", "core.sparseCheckout"),
	]);
	if (list.code !== 0) return null;
	const isSparse = sparse.out.trim() === "true";
	return list.out
		.split("\0")
		.filter(
			(line) =>
				/^[a-z] /.test(line) ||
				(line.startsWith("S ") &&
					(!isSparse || existsSync(join(cwd, line.slice(2))))),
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
	const safe = await withoutOwnFilters(cwd);
	const [head, status, hidden] = await Promise.all([
		git(cwd, "rev-parse", "--verify", "HEAD"),
		capture(
			"git",
			[
				...SAFE,
				"status",
				"--porcelain=v1",
				"-z",
				"--no-renames",
				"--untracked-files=all",
				"--ignore-submodules=none",
				"--",
				":/",
				...exceptPaths(ignored),
			],
			cwd,
			safe,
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
