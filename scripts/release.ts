// scripts/release.ts
// Usage: bun run release X.Y.Z                              release it
//        bun run release X.Y.Z --rehearse [--artifacts <dir>]   go through every step, publish nothing
//
// The whole release (docs/releasing.md). Each step looks at the real state
// (git, GitHub, npm, the MCP Registry) to see whether it is already done, so
// after a failure the same command goes on where it stopped.
//
// A rehearsal cannot publish, for three separate reasons: it works in a temp
// clone whose `origin` is a bare repo next to it, its commands get an
// environment without tokens or logins (rehearsalEnv), and `run` refuses every
// command that could reach a public service (forbiddenInRehearsal).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { expectedAssets } from "./release-assets.ts";
import {
	changelogSection,
	compareVersions,
	dateChangelog,
	notesTitle,
	packProblems,
	parseStageId,
	pendingSection,
	releaseNotes,
	replacePins,
	serverJsonProblems,
} from "./release-text.ts";
import { checkGithubRelease, checkNpm, checkRegistry, getJson, REPO } from "./release-verify.ts";

const API = `repos/${REPO}`;
const PLUGIN = "plugins/claude-code";

export interface Result {
	code: number;
	stdout: string;
	stderr: string;
}
interface RunOptions {
	cwd: string;
	env: Record<string, string | undefined>;
	/** The command talks to the person at the terminal (npm's 2FA, the registry login). */
	interactive?: boolean;
}
export type Exec = (argv: string[], options: RunOptions) => Promise<Result>;

export interface Context {
	version: string;
	/** The checkout to work in: the user's repo, or the temp clone of a rehearsal. */
	dir: string;
	rehearsal: boolean;
	/** A directory with the built release files, for a rehearsal. */
	artifacts?: string;
	env: Record<string, string | undefined>;
	exec: Exec;
	/** y/N from the person at the terminal; null when there is no terminal. */
	ask: (question: string) => boolean | null;
	sleep: (seconds: number) => Promise<unknown>;
	log: (line: string) => void;
}

interface Row {
	name: string;
	result: "PASS" | "SKIP" | "DONE" | "FAIL" | "-";
	seconds: number;
	detail: string;
}

interface Step {
	name: string;
	/** Already done by an earlier run (or by hand)? Not asked in a rehearsal, which always starts fresh. */
	done?: (ctx: Context) => Promise<boolean>;
	/** Returns the detail for the table. */
	run: (ctx: Context) => Promise<string>;
}

/** Thrown by a step that cannot run in this rehearsal. Shown as SKIP, never as PASS. */
class Skip extends Error {}

// --- running commands ---------------------------------------------------------

const show = (argv: string[]) => argv.map((a) => (/[\s"'<>|&]/.test(a) ? JSON.stringify(a) : a)).join(" ");

/** Why a rehearsal must not start this command; null when it may. */
export function forbiddenInRehearsal(argv: string[]): string | null {
	const line = argv.join(" ");
	const refused = [
		/^npm (?!pack --dry-run\b|stage --help$)/,
		/^mcp-publisher (?!validate$|--help$)/,
		/^gh (?!--version$)/,
		// `origin` of a rehearsal is the bare repo in its temp dir.
		/^git (?:.* )?push (?!origin )/,
	];
	return refused.some((pattern) => pattern.test(line)) ? `a rehearsal must not run: ${show(argv)}` : null;
}

// On Windows npm and claude can be `.cmd` shims, which only cmd.exe can start.
function platformArgv(argv: string[]): string[] {
	const isShim = process.platform === "win32" && ["npm", "claude"].includes(argv[0]);
	return isShim ? ["cmd.exe", "/d", "/c", ...argv] : argv;
}

export const spawnCommand: Exec = (argv, { cwd, env, interactive }) =>
	new Promise((done) => {
		const [bin, ...args] = platformArgv(argv);
		const child = spawn(bin, args, { cwd, env, stdio: interactive ? "inherit" : ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout?.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
		child.stderr?.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
		child.on("error", (e) => done({ code: 127, stdout, stderr: e.message }));
		child.on("close", (code) => done({ code: code ?? 1, stdout, stderr }));
	});

interface Extra {
	/** Relative to the checkout. */
	cwd?: string;
	env?: Record<string, string>;
	interactive?: boolean;
}

/** Runs a command and returns its result, whatever the exit code. Every command goes through here. */
async function attempt(ctx: Context, argv: string[], extra: Extra = {}): Promise<Result> {
	const refusal = ctx.rehearsal ? forbiddenInRehearsal(argv) : null;
	if (refusal) throw new Error(refusal);
	return ctx.exec(argv, {
		cwd: join(ctx.dir, extra.cwd ?? "."),
		env: { ...ctx.env, ...extra.env },
		interactive: extra.interactive,
	});
}

/** Runs a command, throws with the end of its output when it fails, returns its stdout. */
async function run(ctx: Context, argv: string[], extra?: Extra): Promise<string> {
	const { code, stdout, stderr } = await attempt(ctx, argv, extra);
	if (code === 0) return stdout.trim();
	const output = `${stdout}\n${stderr}`.trim().split("\n").slice(-60).join("\n");
	throw new Error(`\`${show(argv)}\` exited ${code}\n${output}`);
}

const git = (ctx: Context, ...args: string[]) => run(ctx, ["git", ...args]);

const gh = async (ctx: Context, path: string): Promise<any> => JSON.parse(await run(ctx, ["gh", "api", `${API}/${path}`]));

interface Publishing {
	/** What a real run executes. A rehearsal only prints it. */
	commands: string[][];
	/** Asked before a step that cannot be taken back. */
	question?: string;
	extra?: Extra;
	/** What a rehearsal does instead. */
	rehearse: () => Promise<string>;
}

/** The one gate for everything other people can see. */
export async function publish(ctx: Context, { commands, question, extra, rehearse }: Publishing): Promise<string> {
	if (ctx.rehearsal) {
		for (const argv of commands) ctx.log(`  REHEARSAL: would run: ${show(argv)}`);
		return rehearse();
	}
	if (question) confirmOrStop(ctx, question, commands);
	for (const argv of commands) await run(ctx, argv, extra);
	return "published";
}

function confirmOrStop(ctx: Context, question: string, commands: string[][]): void {
	const answer = ctx.ask(question);
	if (answer) return;
	const reason = answer === null ? "this step needs a person at a terminal" : "you said no";
	throw new Error(
		`stopped: ${reason}. This step did nothing. It would run:\n${commands.map((c) => `    ${show(c)}`).join("\n")}\n` +
			`To go on, in a terminal: bun run release ${ctx.version}`,
	);
}

/** Polls until `ready` returns something. */
async function waitFor<T>(ctx: Context, what: string, seconds: number, tries: number, ready: () => Promise<T | null>): Promise<T> {
	for (let i = 0; i < tries; i++) {
		if (i) await ctx.sleep(seconds);
		const value = await ready();
		if (value !== null) return value;
		if (i === 0) ctx.log(`  waiting for ${what} ...`);
	}
	throw new Error(`${what}: still not there after ${Math.round((seconds * tries) / 60)} minutes. Run the same command again to go on waiting.`);
}

// --- the state of the release ---------------------------------------------------

const branchOf = (ctx: Context) => `chore/release-${ctx.version}`;
const tagOf = (ctx: Context) => `v${ctx.version}`;
const read = (ctx: Context, path: string) => readFileSync(join(ctx.dir, path), "utf8");

const currentBranch = (ctx: Context) => git(ctx, "branch", "--show-current");
const isClean = async (ctx: Context) => (await git(ctx, "status", "--porcelain")) === "";

async function headVersion(ctx: Context): Promise<string> {
	return JSON.parse(await git(ctx, "show", "HEAD:packages/desktop/package.json")).version;
}

interface Pull {
	number: number;
	state: string;
	html_url: string;
	merged_at: string | null;
	merge_commit_sha: string;
	head: { sha: string };
}

async function releasePull(ctx: Context): Promise<Pull | null> {
	const owner = REPO.split("/")[0];
	const pulls: Pull[] = await gh(ctx, `pulls?state=all&head=${owner}:${branchOf(ctx)}`);
	return pulls.find((p) => p.merged_at) ?? pulls.find((p) => p.state === "open") ?? null;
}

const isMerged = async (ctx: Context) => Boolean((await releasePull(ctx))?.merged_at);

async function openPull(ctx: Context): Promise<Pull> {
	const pull = await releasePull(ctx);
	if (!pull) throw new Error(`no pull request for ${branchOf(ctx)}: it was closed? Reopen it, then run the same command again.`);
	return pull;
}

/** The commit to tag: the merge of the release pull request. */
async function mergeCommit(ctx: Context): Promise<string> {
	return ctx.rehearsal ? git(ctx, "rev-parse", "origin/master") : (await openPull(ctx)).merge_commit_sha;
}

async function remoteTag(ctx: Context): Promise<string | null> {
	const line = await git(ctx, "ls-remote", "origin", `refs/tags/${tagOf(ctx)}`);
	return line ? line.split(/\s/)[0] : null;
}

// --- 1. preflight ----------------------------------------------------------------

interface Problem {
	what: string;
	fix: string;
	/** True of this machine or this moment only: a rehearsal reports it and goes on. */
	realOnly?: boolean;
}

async function treeProblems(ctx: Context): Promise<Problem[]> {
	const branch = await currentBranch(ctx);
	if (branch === branchOf(ctx)) return []; // going on after a failure
	const problems: Problem[] = [];
	if (!(await isClean(ctx))) problems.push({ what: "the working tree has changes", fix: "commit them or put them aside" });
	if (branch !== "master") problems.push({ what: `you are on ${branch || "a detached HEAD"}`, fix: "git switch master" });
	else if ((await git(ctx, "rev-parse", "HEAD")) !== (await git(ctx, "rev-parse", "origin/master"))) {
		problems.push({ what: "master is not the same commit as origin/master", fix: "git pull --ff-only" });
	}
	return problems;
}

// The same version is fine: it was bumped on master beforehand, as for 0.9.5,
// or this run goes on after a failure. tagProblems stops one that is released.
async function versionProblems(ctx: Context): Promise<Problem[]> {
	const current = await headVersion(ctx);
	if (compareVersions(ctx.version, current) >= 0) return [];
	return [{ what: `${ctx.version} is lower than the current version ${current}`, fix: "pick the next version" }];
}

async function tagProblems(ctx: Context, merged: boolean): Promise<Problem[]> {
	const sha = await remoteTag(ctx);
	if (!sha || (merged && sha === (await mergeCommit(ctx)))) return [];
	return [{ what: `${tagOf(ctx)} is already on origin, at ${sha.slice(0, 7)}, which is not this release's merge commit`, fix: "pick the next version" }];
}

async function changelogProblems(ctx: Context): Promise<Problem[]> {
	if (pendingSection(read(ctx, "CHANGELOG.md"), ctx.version)) return [];
	return [
		{
			what: `CHANGELOG.md has no text under "## [Unreleased]" or "## [${ctx.version}]"`,
			fix: "write what changed under one of them",
			realOnly: true,
		},
	];
}

interface Tool {
	present: string[];
	missing: string;
	/** Not run in a rehearsal, which has no logins. */
	login?: string[];
	loginFix?: string;
}

const tools: Tool[] = [
	{ present: ["gh", "--version"], missing: "install the GitHub CLI: https://cli.github.com", login: ["gh", "api", "user"], loginFix: "gh auth login" },
	{ present: ["claude", "--version"], missing: "install Claude Code: https://claude.com/claude-code" },
	{
		present: ["npm", "stage", "--help"],
		missing: "install an npm that knows `npm stage`: npm install -g npm@latest",
		login: ["npm", "whoami"],
		loginFix: "npm login (an account in the @roadraven scope)",
	},
	{ present: ["mcp-publisher", "--help"], missing: "install it: https://github.com/modelcontextprotocol/registry/releases" },
];

async function toolProblems(ctx: Context, tool: Tool): Promise<Problem[]> {
	if ((await attempt(ctx, tool.present)).code !== 0) {
		return [{ what: `\`${show(tool.present)}\` does not run`, fix: tool.missing, realOnly: true }];
	}
	if (ctx.rehearsal || !tool.login || (await attempt(ctx, tool.login)).code === 0) return [];
	return [{ what: `\`${show(tool.login)}\` fails: not logged in`, fix: `${tool.loginFix}` }];
}

// The Release workflow builds its delta patches against /releases/latest and
// stops when that release has no files.
async function latestReleaseProblems(): Promise<Problem[]> {
	try {
		const latest = await getJson(`https://api.github.com/${API}/releases/latest`);
		const problem = await checkGithubRelease(latest.tag_name.slice(1));
		if (!problem) return [];
		return [{ what: `the latest GitHub release ${latest.tag_name} is not complete: ${problem}`, fix: "re-run its failed jobs, or delete an empty release made by hand" }];
	} catch (e) {
		return [{ what: `cannot read the latest GitHub release: ${(e as Error).message}`, fix: "check the network", realOnly: true }];
	}
}

async function preflight(ctx: Context): Promise<string> {
	await git(ctx, "fetch", "origin", "master", "--tags");
	// If gh does not work, its own line below says so.
	const merged = !ctx.rehearsal && (await isMerged(ctx).catch(() => false));
	const found = await Promise.all([
		treeProblems(ctx),
		versionProblems(ctx),
		tagProblems(ctx, merged),
		changelogProblems(ctx),
		...tools.map((tool) => toolProblems(ctx, tool)),
		latestReleaseProblems(),
	]);
	const problems = found.flat();
	for (const p of problems) ctx.log(`  ${ctx.rehearsal && p.realOnly ? "a real run would stop here" : "problem"}: ${p.what}\n    fix: ${p.fix}`);
	if (problems.some((p) => !(ctx.rehearsal && p.realOnly))) throw new Error("fix the problems above, then run the same command again");
	return problems.length ? `${problems.length} thing(s) to fix before a real run, listed above` : "nothing in the way";
}

// --- 2-6. the release commit --------------------------------------------------------

async function releaseBranch(ctx: Context): Promise<string> {
	const branch = branchOf(ctx);
	const known = await git(ctx, "branch", "--all", "--list", branch, `origin/${branch}`);
	await git(ctx, "switch", ...(known ? [branch] : ["-c", branch]));
	return branch;
}

const onReleaseBranch = async (ctx: Context) => (await currentBranch(ctx)) === branchOf(ctx) || (await isMerged(ctx));

const PLACEHOLDER = "## [Unreleased]\n\n### Changed\n\n- Placeholder: the changelog had no text for this version when it was rehearsed.\n\n";

function updateChangelog(ctx: Context): void {
	const path = join(ctx.dir, "CHANGELOG.md");
	let text = readFileSync(path, "utf8");
	if (ctx.rehearsal && !pendingSection(text, ctx.version)) text = text.replace(/^## \[/m, `${PLACEHOLDER}$&`);
	const today = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, local
	writeFileSync(path, dateChangelog(text, ctx.version, today));
}

async function bump(ctx: Context): Promise<string> {
	const previous = await headVersion(ctx);
	await run(ctx, ["bun", "scripts/bump-version.ts", ctx.version]);
	updateChangelog(ctx);
	const prose = (await git(ctx, "ls-files", "README.md", "docs/*.md")).split("\n");
	for (const file of prose) {
		const path = join(ctx.dir, file);
		const before = readFileSync(path, "utf8");
		const { text, left } = replacePins(before, previous, ctx.version);
		if (text !== before) writeFileSync(path, text);
		for (const line of left) ctx.log(`  left as history, check it: ${file}: ${line.trim()}`);
	}
	return `${previous} -> ${ctx.version}, pins in ${(await git(ctx, "diff", "--name-only", "--", "README.md", "docs")).split("\n").length} docs files`;
}

const bumpSubject = (ctx: Context) => `chore(release): bump version to ${ctx.version}`;

// This commit is made only after the checks passed, so with it on the branch
// and nothing left to commit, bump, checks and commit are done.
async function isCommitted(ctx: Context): Promise<boolean> {
	if (await isMerged(ctx)) return true;
	const subjects = (await git(ctx, "log", "--format=%s", "origin/master..HEAD")).split("\n");
	return subjects.includes(bumpSubject(ctx)) && (await isClean(ctx));
}

async function checks(ctx: Context): Promise<string> {
	const verify = run(ctx, ["bun", "run", "verify"]);
	const besideVerify = async () => {
		// `verify` runs the workspaces' tests; these two are in no workspace.
		// The first holds the regression tests for 0.9.3's endless getRoadmap
		// loop after a compaction, which hung the session.
		await run(ctx, ["claude", "plugin", "test", "plugins/roadraven-hud"]);
		// CI=true would demand built installers (installer-artifacts.test.ts).
		await run(ctx, ["bun", "run", "--cwd", "packages/desktop", "test:release"], { env: { CI: "" } });
		await run(ctx, ["bun", "run", "demo:build"]);
		await run(ctx, ["bun", "run", "view:build"]);
	};
	const failed = (await Promise.allSettled([verify, besideVerify()])).find((r) => r.status === "rejected");
	if (failed) throw failed.reason;
	return "verify, Claude Code pane tests, release tests, demo and viewer pages";
}

async function commitStaged(ctx: Context, message: string): Promise<string[]> {
	if ((await attempt(ctx, ["git", "diff", "--cached", "--quiet"])).code === 0) return [];
	await git(ctx, "commit", "-m", message); // runs the pre-commit hook
	return [message];
}

async function commit(ctx: Context): Promise<string> {
	await git(ctx, "add", "--update", "--", ".", ":(exclude)docs/demo", ":(exclude)docs/view");
	const bumped = await commitStaged(ctx, bumpSubject(ctx));
	await git(ctx, "add", "--all", "--", "docs/demo", "docs/view");
	const demo = await commitStaged(ctx, "chore(demo): rebuild");
	return [...bumped, ...demo].join("; ");
}

async function smoke(ctx: Context): Promise<string> {
	const output = await run(ctx, ["bun", "scripts/release-smoke.ts"]);
	ctx.log(output.replace(/^/gm, "  "));
	// It skips the upgrade when it finds no older tag. A real run has fetched the tags.
	if (/^SKIP/m.test(output)) throw new (ctx.rehearsal ? Skip : Error)("the upgrade was not tested, see above");
	return "fresh install and upgrade";
}

/** The pull request shows this HEAD (it is pushed only after the smoke test), or it is merged. */
async function isProposed(ctx: Context): Promise<boolean> {
	const pull = await releasePull(ctx);
	return Boolean(pull?.merged_at) || pull?.head.sha === (await git(ctx, "rev-parse", "HEAD"));
}

// --- 7-10. pull request, merge, tag ----------------------------------------------------

async function propose(ctx: Context): Promise<string> {
	const branch = branchOf(ctx);
	const push = ["git", "push", "origin", `${branch}:refs/heads/${branch}`];
	const body = changelogSection(read(ctx, "CHANGELOG.md"), ctx.version) ?? "";
	const title = `chore(release): ${ctx.version}`;
	const create = ["gh", "api", "-X", "POST", `${API}/pulls`, "-f", `title=${title}`, "-f", `head=${branch}`, "-f", "base=master", "-f"];
	const isOpen = !ctx.rehearsal && (await releasePull(ctx));
	await publish(ctx, {
		commands: isOpen ? [push] : [push, [...create, ctx.rehearsal ? "body=<the changelog section>" : `body=${body}`]],
		rehearse: () => run(ctx, push),
	});
	return ctx.rehearsal ? "pushed to the local origin; the pull request was not opened" : (await openPull(ctx)).html_url;
}

/** Waits for a workflow's newest run on a commit and throws unless it succeeded. */
async function waitForRun(ctx: Context, workflow: string, sha: string, event: string): Promise<{ id: number; html_url: string }> {
	const finished = await waitFor(ctx, `${workflow} on ${sha.slice(0, 7)}`, 30, 180, async () => {
		const { workflow_runs } = await gh(ctx, `actions/workflows/${workflow}/runs?head_sha=${sha}&event=${event}`);
		return workflow_runs[0]?.status === "completed" ? workflow_runs[0] : null;
	});
	if (finished.conclusion === "success") return finished;
	throw new Error(`${workflow} ended with ${finished.conclusion}: ${finished.html_url}\nRe-run its failed jobs there or push a fix to the branch, then run the same command again.`);
}

async function ci(ctx: Context): Promise<string> {
	if (ctx.rehearsal) throw new Skip("GitHub only; the checks step does not cover its Playwright and Windows jobs");
	return (await waitForRun(ctx, "ci.yml", (await openPull(ctx)).head.sha, "pull_request")).html_url;
}

async function merge(ctx: Context): Promise<string> {
	const pull = ctx.rehearsal ? null : await openPull(ctx);
	const number = pull?.number ?? "<number>";
	const detail = await publish(ctx, {
		question: `CI is green. Merge pull request #${number} into master? ${pull?.html_url}`,
		commands: [["gh", "api", "-X", "PUT", `${API}/pulls/${number}/merge`, "-f", "merge_method=merge", "-f", `sha=${pull?.head.sha ?? "<head>"}`]],
		rehearse: async () => {
			await git(ctx, "switch", "master");
			await git(ctx, "merge", "--no-ff", "-m", `Merge ${branchOf(ctx)}`, branchOf(ctx));
			await git(ctx, "push", "origin", "master");
			return "merged on the local origin";
		},
	});
	await git(ctx, "switch", "master");
	await git(ctx, "pull", "--ff-only", "origin", "master");
	return detail;
}

async function tag(ctx: Context): Promise<string> {
	await git(ctx, "fetch", "origin", "master");
	const sha = await mergeCommit(ctx);
	const local = await git(ctx, "tag", "--list", tagOf(ctx), "--format=%(objectname)");
	if (local && local !== sha) throw new Error(`the local tag ${tagOf(ctx)} is not the merge commit ${sha.slice(0, 7)}: git tag -d ${tagOf(ctx)}`);
	const commands = [...(local ? [] : [["git", "tag", tagOf(ctx), sha]]), ["git", "push", "origin", `refs/tags/${tagOf(ctx)}`]];
	await publish(ctx, {
		question: `Tag ${sha.slice(0, 7)} as ${tagOf(ctx)} and push it? This starts the Release workflow.`,
		commands,
		rehearse: async () => {
			for (const argv of commands) await run(ctx, argv);
			return "";
		},
	});
	return `${tagOf(ctx)} at ${sha.slice(0, 7)}${ctx.rehearsal ? " on the local origin" : ""}`;
}

// --- 11. the built files ------------------------------------------------------------

async function sha256(path: string): Promise<string> {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path)) hash.update(chunk);
	return hash.digest("hex");
}

/** What is wrong with a directory of built release files; empty when nothing is. */
export async function artifactProblems(dir: string, version: string): Promise<string[]> {
	const paths = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
	const files = new Map(paths.map((f) => [f.name, join(f.parentPath, f.name)]));
	const missing = expectedAssets(version).filter((name) => !files.has(name));
	if (missing.length) return [`missing: ${missing.join(", ")}`];

	const problems: string[] = [];
	// `<hash>  <name>`, or `<hash> *<name>` for a file hashed in binary mode.
	const sums = new Map([...readFileSync(`${files.get("SHA256SUMS")}`, "utf8").matchAll(/^([0-9a-f]{64}) [ *](.+?)\r?$/gm)].map((m) => [m[2], m[1]]));
	for (const [name, path] of files) {
		if (name !== "SHA256SUMS" && sums.get(name) !== (await sha256(path))) problems.push(`${name}: SHA256SUMS has ${sums.has(name) ? "another hash" : "no line for it"}`);
		if (!name.endsWith("-update.json")) continue;
		const built = JSON.parse(readFileSync(path, "utf8")).version;
		if (built !== version) problems.push(`${name}: version ${built}, not ${version}`);
	}
	return problems;
}

async function build(ctx: Context): Promise<string> {
	if (ctx.rehearsal) {
		if (!ctx.artifacts) throw new Skip("no --artifacts <dir>; the installers are built on GitHub's Windows, Linux and macOS machines");
		const problems = await artifactProblems(ctx.artifacts, ctx.version);
		if (problems.length) throw new Error(`release files in ${ctx.artifacts}:\n  ${problems.join("\n  ")}`);
		return `${expectedAssets(ctx.version).length} files, SHA256SUMS and versions are right`;
	}
	const { html_url } = await waitForRun(ctx, "release.yml", await mergeCommit(ctx), "push");
	const problem = await checkGithubRelease(ctx.version);
	if (problem) throw new Error(`the GitHub release is not complete: ${problem}`);
	return html_url;
}

// --- 12-15. npm, MCP Registry, notes, verify ----------------------------------------------

async function stageId(ctx: Context): Promise<string> {
	const { id, html_url } = await waitForRun(ctx, "release.yml", await mergeCommit(ctx), "push");
	const { jobs } = await gh(ctx, `actions/runs/${id}/jobs?per_page=100`);
	const job = jobs.find((j: { name: string }) => j.name.includes("@roadraven/mcp"));
	const log = job ? await run(ctx, ["gh", "api", `${API}/actions/jobs/${job.id}/logs`, "--allow-escape-sequences"]) : "";
	const found = parseStageId(log, ctx.version);
	if (!found) throw new Error(`no npm stage id in the log of ${html_url}\nLook with \`npm stage list @roadraven/mcp\`, then \`npm stage approve <id>\`, then run the same command again.`);
	return found;
}

async function rehearseNpm(ctx: Context): Promise<string> {
	await run(ctx, ["bun", "run", "--cwd", PLUGIN, "build"]);
	const problems = packProblems(await run(ctx, ["npm", "pack", "--dry-run", "--json"], { cwd: PLUGIN }), ctx.version);
	if (problems.length) throw new Error(problems.join("\n"));
	return "npm pack --dry-run: right files, right version";
}

// CI can only stage the package. The approval needs a person's 2FA, typed into
// npm itself: keep it that way (see publish-npm-mcp in release.yml).
async function npm(ctx: Context): Promise<string> {
	const id = ctx.rehearsal ? "<stage id from the Release run's log>" : await stageId(ctx);
	return publish(ctx, {
		question: `Approve @roadraven/mcp@${ctx.version} on npm (stage ${id})? npm asks for your 2FA. A published version cannot be replaced.`,
		commands: [["npm", "stage", "approve", id]],
		extra: { interactive: true },
		rehearse: () => rehearseNpm(ctx),
	});
}

async function rehearseRegistry(ctx: Context): Promise<string> {
	// mcp-publisher keeps its login in the home directory: give it an empty one.
	const home = join(ctx.dir, "..", "home");
	mkdirSync(home, { recursive: true });
	const { code, stdout, stderr } = await attempt(ctx, ["mcp-publisher", "validate"], { cwd: PLUGIN, env: { HOME: home, USERPROFILE: home } });
	if (code === 0) return "mcp-publisher validate";
	if (code !== 127) throw new Error(`mcp-publisher validate: ${stdout}${stderr}`);
	const problems = serverJsonProblems(JSON.parse(read(ctx, `${PLUGIN}/server.json`)), JSON.parse(read(ctx, `${PLUGIN}/package.json`)), ctx.version);
	if (problems.length) throw new Error(`server.json: ${problems.join("; ")}`);
	return "server.json checked offline (mcp-publisher is not installed)";
}

async function registry(ctx: Context): Promise<string> {
	// The registry looks the package up on npm, which takes a moment after the approval.
	if (!ctx.rehearsal) await waitFor(ctx, `npm to serve ${ctx.version}`, 15, 20, async () => ((await checkNpm(ctx.version)) ? null : true));
	return publish(ctx, {
		question: `Publish ${ctx.version} to the MCP Registry? It asks you to log in with GitHub. A published version cannot be replaced.`,
		commands: [["mcp-publisher", "login", "github"], ["mcp-publisher", "publish"]],
		extra: { cwd: PLUGIN, interactive: true },
		rehearse: () => rehearseRegistry(ctx),
	});
}

const githubRelease = (ctx: Context): Promise<{ id: number; body: string }> => gh(ctx, `releases/tags/${tagOf(ctx)}`);

async function notes(ctx: Context): Promise<string> {
	const file = join(mkdtempSync(join(tmpdir(), "rr-release-notes-")), `${tagOf(ctx)}.md`);
	writeFileSync(file, releaseNotes(read(ctx, "CHANGELOG.md"), ctx.version, REPO));
	const id = ctx.rehearsal ? "<id>" : (await githubRelease(ctx)).id;
	await publish(ctx, {
		commands: [["gh", "api", "-X", "PATCH", `${API}/releases/${id}`, "-F", `body=@${file}`]],
		rehearse: async () => "",
	});
	return file;
}

async function verifyRelease(ctx: Context): Promise<string> {
	if (ctx.rehearsal) {
		const newest = (await git(ctx, "show", "HEAD~1:packages/desktop/package.json").then(JSON.parse)).version;
		const { stdout } = await attempt(ctx, ["bun", "scripts/release-verify.ts", newest]);
		throw new Skip(`${ctx.version} is not public. The public ${newest}: ${stdout.trim().split("\n").at(-1)}`);
	}
	return waitFor(ctx, "every public place to show the new version", 30, 20, async () => {
		const { code, stdout } = await attempt(ctx, ["bun", "scripts/release-verify.ts", ctx.version]);
		if (code !== 0) ctx.log(stdout.trim().replace(/^/gm, "  "));
		return code === 0 ? "GitHub, npm, MCP Registry, marketplace" : null;
	});
}

export const steps: Step[] = [
	{ name: "preflight", run: preflight },
	{ name: "release branch", done: onReleaseBranch, run: releaseBranch },
	{ name: "version, pins, changelog", done: isCommitted, run: bump },
	{ name: "checks", done: isCommitted, run: checks },
	{ name: "commit", done: isCommitted, run: commit },
	{ name: "plugin install and upgrade", done: isProposed, run: smoke },
	{ name: "push, pull request", done: isProposed, run: propose },
	{ name: "CI", done: isMerged, run: ci },
	{ name: "merge", done: isMerged, run: merge },
	{ name: "tag", done: async (ctx) => (await remoteTag(ctx)) === (await mergeCommit(ctx)), run: tag },
	{ name: "Release workflow", run: build },
	{ name: "npm", done: async (ctx) => !(await checkNpm(ctx.version)), run: npm },
	{ name: "MCP Registry", done: async (ctx) => !(await checkRegistry(ctx.version)), run: registry },
	{ name: "release notes", done: async (ctx) => (await githubRelease(ctx)).body.startsWith(notesTitle(ctx.version)), run: notes },
	{ name: "verify", run: verifyRelease },
];

// --- running the steps ----------------------------------------------------------------

async function runStep(ctx: Context, step: Step): Promise<Omit<Row, "name" | "seconds">> {
	try {
		if (!ctx.rehearsal && (await step.done?.(ctx))) return { result: "DONE", detail: "already done" };
		return { result: "PASS", detail: await step.run(ctx) };
	} catch (e) {
		const detail = (e as Error).message;
		return { result: e instanceof Skip ? "SKIP" : "FAIL", detail };
	}
}

/** Runs the steps in order and stops at the first failure. */
export async function runSteps(ctx: Context, list = steps): Promise<Row[]> {
	const rows: Row[] = [];
	for (const [i, step] of list.entries()) {
		if (rows.at(-1)?.result === "FAIL" || rows.at(-1)?.result === "-") {
			rows.push({ name: step.name, result: "-", seconds: 0, detail: "not reached" });
			continue;
		}
		ctx.log(`\n[${i + 1}/${list.length}] ${step.name}`);
		const started = Date.now();
		const outcome = await runStep(ctx, step);
		rows.push({ name: step.name, seconds: Math.round((Date.now() - started) / 1000), ...outcome });
		ctx.log(`  ${outcome.result}: ${outcome.detail}`);
	}
	return rows;
}

const table = (rows: Row[]) =>
	["step                        result  seconds  detail", ...rows.map((r) => [r.name.padEnd(27), r.result.padEnd(7), String(r.seconds).padStart(7), ` ${r.detail.split("\n")[0]}`].join(" "))].join("\n");

const succeeded = (rows: Row[]) => rows.every((r) => r.result !== "FAIL" && r.result !== "-");

// --- the rehearsal ---------------------------------------------------------------------

/** The environment without anything that proves who you are to GitHub, npm or the MCP Registry. */
export function rehearsalEnv(env: Record<string, string | undefined>, root: string): Record<string, string | undefined> {
	const secret = /TOKEN|SECRET|PASSWORD|CREDENTIAL|API_KEY|SSH_AUTH_SOCK|^npm_config_/i;
	return {
		...Object.fromEntries(Object.entries(env).filter(([name]) => !secret.test(name))),
		NPM_CONFIG_USERCONFIG: join(root, "npmrc"),
		NPM_CONFIG_GLOBALCONFIG: join(root, "npmrc-global"),
		GH_CONFIG_DIR: join(root, "gh"),
		CLAUDE_CONFIG_DIR: join(root, "claude"),
		GIT_TERMINAL_PROMPT: "0",
	};
}

/** Everything a rehearsal must leave alone in the user's repo. */
async function snapshot(source: Context): Promise<string> {
	return (
		await Promise.all([
			git(source, "rev-parse", "HEAD", "--abbrev-ref", "HEAD"),
			git(source, "--no-optional-locks", "status", "--porcelain"),
			git(source, "for-each-ref", "refs/heads", "refs/tags"),
		])
	).join("\n");
}

// A bare repo with the committed HEAD as master, and a clone of it.
async function cloneForRehearsal(source: Context, ctx: Context): Promise<string> {
	const bare = join(ctx.dir, "..", "origin.git");
	const at = { ...ctx, dir: join(ctx.dir, "..") };
	const inBare = (...args: string[]) => ["git", "--git-dir", bare, ...args];
	await run(at, ["git", "init", "--bare", "--initial-branch=master", bare]);
	await run(at, inBare("fetch", "--update-shallow", source.dir, "+HEAD:refs/heads/master", "refs/tags/*:refs/tags/*"));
	// release-smoke upgrades from the previous tag, which a checkout may not have.
	const previous = `refs/tags/v${await headVersion(source)}`;
	if ((await attempt(at, inBare("rev-parse", "--verify", previous))).code !== 0) {
		const fetched = await attempt(at, inBare("-c", "credential.helper=", "fetch", "--update-shallow", `https://github.com/${REPO}`, `${previous}:${previous}`));
		if (fetched.code !== 0) ctx.log(`  no ${previous} to upgrade from: ${fetched.stderr.trim()}`);
	}
	await run(at, ["git", "clone", bare, ctx.dir]);
	const who = async (key: string) => (await attempt(source, ["git", "config", key])).stdout.trim() || "rehearsal@localhost";
	const settings = [["user.name", await who("user.name")], ["user.email", await who("user.email")], ["commit.gpgsign", "false"], ["credential.helper", ""]];
	for (const [key, value] of settings) await git(ctx, "config", key, value);
	await run(ctx, ["bun", "install"]);
	return `${(await git(ctx, "rev-parse", "--short", "HEAD"))} as master, in ${ctx.dir}`;
}

/** Goes through every step in a temp clone. `source` is the user's checkout. */
export async function rehearse(source: Context): Promise<Row[]> {
	const root = mkdtempSync(join(tmpdir(), "rr-release-rehearsal-"));
	const ctx: Context = { ...source, dir: join(root, basename(resolve(source.dir))), rehearsal: true, env: rehearsalEnv(source.env, root) };
	const before = await snapshot(source);
	const rows = await runSteps(ctx, [
		{ name: "temp clone, bun install", run: () => cloneForRehearsal(source, ctx) },
		...steps,
	]);
	const untouched = await runSteps(source, [
		{
			name: "your repo is untouched",
			run: async () => {
				if ((await snapshot(source)) !== before) throw new Error("HEAD, status, branches or tags of your repo changed while the rehearsal ran");
				return "HEAD, status, branches and tags are as before";
			},
		},
	]);
	const all = [...rows, ...untouched];
	if (succeeded(all)) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
	else ctx.log(`\nThe clone is still in ${root}, to look at.`);
	return all;
}

// --- the command ----------------------------------------------------------------------

const USAGE = "Usage: bun run release X.Y.Z [--rehearse [--artifacts <dir>]]";

export function parseArgs(args: string[]): Pick<Context, "version" | "rehearsal" | "artifacts"> {
	const [version, ...flags] = args;
	if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error(`${USAGE}\nX.Y.Z is a stable version such as 1.2.3, got: ${version}`);
	const rehearsal = flags[0] === "--rehearse";
	const artifacts = rehearsal && flags[1] === "--artifacts" ? flags[2] : undefined;
	const understood = Number(rehearsal) + (artifacts ? 2 : 0);
	if (flags.length !== understood) throw new Error(`${USAGE}\nnot understood: ${flags.slice(understood).join(" ")}`);
	if (artifacts && !existsSync(artifacts)) throw new Error(`no such directory: ${artifacts}`);
	return { version, rehearsal, artifacts: artifacts && resolve(artifacts) };
}

async function main(): Promise<void> {
	const options = parseArgs(process.argv.slice(2));
	const ctx: Context = {
		...options,
		dir: process.cwd(),
		env: process.env,
		exec: spawnCommand,
		ask: (question) => (process.stdin.isTTY ? confirm(`\n${question}`) : null),
		sleep: (seconds) => Bun.sleep(seconds * 1000),
		log: console.log,
	};
	const rows = options.rehearsal ? await rehearse(ctx) : await runSteps(ctx);
	console.log(`\n${table(rows)}\n`);
	if (succeeded(rows)) return console.log(options.rehearsal ? "Rehearsal passed. Nothing was published." : `v${ctx.version} is released. Announce it.`);
	console.log(options.rehearsal ? "Rehearsal failed. Nothing was published." : `Not finished. Fix the failure, then run the same command again: bun run release ${ctx.version}`);
	process.exitCode = 1;
}

if (import.meta.main) await main().catch((e) => {
	console.error((e as Error).message);
	process.exitCode = 1;
});
