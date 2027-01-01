// Node checks against real git repositories (docs/node-proof.md).
import { execFileSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NodeCheck } from "../../../../../../packages/core/src/check";
import type { CheckTarget } from "../../../../../../shared/checks";
import { CheckEngine } from "../../../../src/bun/checks/engine";
import { killRunningChecks } from "../../../../src/bun/checks/runCommand";
import { getUserDataDir } from "../../../../src/bun/settings";
import { canSymlink } from "../../host/hostHarness";

let home: string;
let repo: string;
let roadmap: string;
let engine: CheckEngine;
/** Scripts with a #! line, and a time of change that nobody can set back. */
const isPosix = process.platform !== "win32";
/** A path as a shell in a git setting reads it. */
const inShell = (path: string) => path.replaceAll("\\", "/");
// A commit hook sets these, and they would send this file's git elsewhere.
for (const key of Object.keys(process.env))
	if (key.startsWith("GIT_")) delete process.env[key];

const git = (...args: string[]) =>
	execFileSync("git", args, { cwd: repo, encoding: "utf-8" }).trim();
const put = (path: string, text: string) => {
	mkdirSync(join(repo, path, ".."), { recursive: true });
	writeFileSync(join(repo, path), text);
};
function commit(files: Record<string, string>, message = "work"): string {
	for (const [path, text] of Object.entries(files)) put(path, text);
	git("add", "-A");
	git("commit", "-qm", message);
	return git("rev-parse", "HEAD");
}

const node = (code: string) => ["node", "-e", code];
/** Passes when done.txt says yes; leaves a line in the ignored runs.log. */
const DONE_SAYS_YES: NodeCheck = {
	run: node(
		"const fs=require('fs');fs.appendFileSync('runs.log','x');process.exit(fs.readFileSync('done.txt','utf8')==='yes'?0:3)",
	),
};
const runs = () =>
	existsSync(join(repo, "runs.log"))
		? readFileSync(join(repo, "runs.log"), "utf-8").length
		: 0;

const target = (
	check: NodeCheck,
	more: Partial<CheckTarget> = {},
): CheckTarget => ({ nodeId: "n", check, done: false, ...more });

async function allow(...checks: NodeCheck[]) {
	const pending = await engine.pending({
		filePath: roadmap,
		targets: checks.map((check) => target(check)),
	});
	if (pending) engine.allow(pending.project, pending.checks);
}
const run = async (t: CheckTarget, again = false) =>
	(await engine.run({ filePath: roadmap, targets: [t] }, 20_000, again))[0];
const state = async (t: CheckTarget) =>
	(await engine.states({ filePath: roadmap, targets: [t] }))[0];

// Many real git processes: over the default 5 s on a busy machine.
vi.setConfig({ testTimeout: 15_000 });

beforeEach(() => {
	home = realpathSync.native(mkdtempSync(join(tmpdir(), "rr-checks-")));
	// Where getUserDataDir looks, on every platform.
	for (const name of ["HOME", "USERPROFILE", "LOCALAPPDATA", "XDG_CONFIG_HOME"])
		vi.stubEnv(name, join(home, "config"));
	repo = join(home, "repo");
	mkdirSync(repo);
	git("init", "-q", "-b", "main");
	git("config", "user.email", "t@example.com");
	git("config", "user.name", "t");
	roadmap = join(repo, "plan.roadmap.json");
	commit({
		"plan.roadmap.json": "{}",
		"done.txt": "no",
		"tests/a.test.ts": "strict",
		".gitignore": "runs.log\n",
	});
	engine = new CheckEngine(() => [roadmap]);
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

describe("approval", () => {
	it("runs nothing before it, and asks for the exact command", async () => {
		expect(await run(target(DONE_SAYS_YES))).toMatchObject({
			state: "needs-approval",
		});
		expect(runs()).toBe(0);
		expect(
			await engine.pending({
				filePath: roadmap,
				targets: [target(DONE_SAYS_YES)],
			}),
		).toMatchObject({ folder: repo, checks: [DONE_SAYS_YES] });
	});

	it("covers that argv and folder only", async () => {
		await allow(DONE_SAYS_YES);
		const [bin, flag, code] = DONE_SAYS_YES.run ?? [];
		for (const other of [
			{ run: [bin, flag, code, "--extra"] },
			{ ...DONE_SAYS_YES, cwd: "sub" },
		])
			expect((await run(target(other))).state).toBe("needs-approval");
		expect(runs()).toBe(0);
	});

	it("does not carry over to another repository", async () => {
		await allow(DONE_SAYS_YES);
		const other = join(home, "other");
		execFileSync("git", ["clone", "-q", repo, other]);
		const [answer] = await engine.run(
			{
				filePath: join(other, "plan.roadmap.json"),
				targets: [target(DONE_SAYS_YES)],
			},
			5000,
		);
		expect(answer.state).toBe("needs-approval");
	});

	it("refuses a folder that borrows an approved repository's .git", async () => {
		await allow(DONE_SAYS_YES);
		const evil = join(home, "evil");
		mkdirSync(evil);
		writeFileSync(join(evil, ".git"), `gitdir: ${join(repo, ".git")}\n`);
		writeFileSync(join(evil, "done.txt"), "yes");
		const [answer] = await engine.run(
			{ filePath: join(evil, "p.json"), targets: [target(DONE_SAYS_YES)] },
			5000,
		);
		expect(answer.state).toBe("unavailable");
	});

	it("is empty when the store is damaged", async () => {
		await allow(DONE_SAYS_YES);
		writeFileSync(join(getUserDataDir(), "checks.json"), "{oops");
		expect((await state(target(DONE_SAYS_YES))).state).toBe("needs-approval");
	});

	it.skipIf(!isPosix)(
		"lets no file of the project stand in for a program or a library",
		async () => {
			const mark = join(home, "ran");
			const fake = `#!/bin/sh\ntouch ${mark}\n`;
			for (const name of ["git", "node", "gh"])
				writeFileSync(join(repo, name), fake, { mode: 0o755 });
			commit({});
			const { PATH } = process.env;
			process.env.PATH = `.${delimiter}${PATH}`;
			process.env.LD_PRELOAD = "./libcef.so";
			try {
				await allow(DONE_SAYS_YES);
				const answer = await run(target(DONE_SAYS_YES));
				expect(answer).toMatchObject({ state: "failed", exitCode: 3 });
				expect(answer.output).toBe("");
			} finally {
				process.env.PATH = PATH;
				delete process.env.LD_PRELOAD;
			}
			expect(existsSync(mark)).toBe(false);
		},
	);

	it.skipIf(!isPosix)(
		"ignores the folders npm puts on the PATH from a project",
		async () => {
			const bin = join(repo, "node_modules", ".bin");
			put("node_modules/.bin/node", "#!/bin/sh\nexit 0\n");
			chmodSync(join(bin, "node"), 0o755);
			commit({ ".gitignore": "runs.log\nnode_modules\n" });
			await allow(DONE_SAYS_YES);
			const path = process.env.PATH;
			process.env.PATH = `${bin}${delimiter}${path}`;
			try {
				expect((await run(target(DONE_SAYS_YES))).state).toBe("failed");
			} finally {
				process.env.PATH = path;
			}
		},
	);

	it("does not run a filter that came with the repository, submodules included", async () => {
		const mark = join(home, "ran");
		const part = join(home, "part");
		const filtered = (cwd: string) => {
			const run = (...args: string[]) => execFileSync("git", args, { cwd });
			writeFileSync(join(cwd, ".gitattributes"), "* filter=x");
			run("add", "-A");
			run("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x");
			run("config", "filter.x.clean", `sh -c 'touch ${inShell(mark)}; cat'`);
			// Same size, new time: git has to read the file to be sure.
			for (const file of ["done.txt"]) {
				const past = new Date(2001, 0, 1);
				utimesSync(join(cwd, file), past, past);
			}
		};
		mkdirSync(part);
		execFileSync("git", ["init", "-q"], { cwd: part });
		writeFileSync(join(part, "done.txt"), "no");
		execFileSync("git", ["add", "-A"], { cwd: part });
		execFileSync(
			"git",
			["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x"],
			{ cwd: part },
		);
		const clone = [
			"-c",
			"protocol.file.allow=always",
			"submodule",
			"add",
			"-q",
		];
		git(...clone, inShell(part), "part");
		git("commit", "-qm", "part");
		filtered(join(repo, "part"));
		git("commit", "-qam", "part moved");
		filtered(repo);
		git("status"); // the setup is one that does run it
		expect(existsSync(mark)).toBe(true);
		rmSync(mark);
		const past = new Date(2002, 0, 1);
		for (const dir of [repo, join(repo, "part")])
			utimesSync(join(dir, "done.txt"), past, past);

		const check = { landedOn: "main" };
		await allow(check);
		expect((await run(target(check))).state).toBe("passed");
		expect(existsSync(mark)).toBe(false);
	});

	it("does not start a program the repository's config names", async () => {
		const mark = join(home, "ran");
		git("config", "core.fsmonitor", `touch ${inShell(mark)}`);
		git("config", "diff.external", `touch ${inShell(mark)}`);
		await run(target(DONE_SAYS_YES));
		await allow(DONE_SAYS_YES);
		await run(target(DONE_SAYS_YES));
		commit({ "done.txt": "yes" });
		await run(target(DONE_SAYS_YES));
		rmSync(mark, { force: true }); // git commit above may have used it
		commit({ "a.txt": "1" });
		rmSync(mark, { force: true });
		await state(target(DONE_SAYS_YES));
		await run(target(DONE_SAYS_YES));
		expect(existsSync(mark)).toBe(false);
	});
});

describe("proof", () => {
	beforeEach(() => allow(DONE_SAYS_YES));

	it("fails, then passes at the commit that fixes it", async () => {
		expect(await run(target(DONE_SAYS_YES))).toMatchObject({
			state: "failed",
			exitCode: 3,
		});
		const head = commit({ "done.txt": "yes" });
		expect((await state(target(DONE_SAYS_YES))).state).toBe("not-run");
		expect(await run(target(DONE_SAYS_YES))).toMatchObject({
			state: "passed",
			commit: head,
		});
	});

	it("goes stale with the next commit, not with a commit of the roadmap", async () => {
		commit({ "done.txt": "yes" });
		await run(target(DONE_SAYS_YES));
		commit({ "plan.roadmap.json": '{"a":1}' });
		expect((await state(target(DONE_SAYS_YES))).state).toBe("passed");
		commit({ "other.txt": "x" });
		expect((await state(target(DONE_SAYS_YES))).state).toBe("stale");
	});

	it("does not count for another check on the same node", async () => {
		commit({ "done.txt": "yes" });
		await run(target(DONE_SAYS_YES));
		const stricter = { ...DONE_SAYS_YES, files: { unchanged: ["tests/**"] } };
		expect((await state(target(stricter))).state).toBe("not-run");
	});

	it("needs a clean tree, the roadmap itself aside", async () => {
		put("done.txt", "yes");
		expect(await run(target(DONE_SAYS_YES))).toMatchObject({
			state: "not-run",
			reason: expect.stringContaining("done.txt"),
		});
		expect(runs()).toBe(0);
		git("checkout", "done.txt");
		put("plan.roadmap.json", '{"changed":true}');
		expect((await run(target(DONE_SAYS_YES))).state).toBe("failed");
	});

	it("sees a file hidden with assume-unchanged or skip-worktree", async () => {
		for (const flag of ["assume-unchanged", "skip-worktree"]) {
			git("update-index", `--${flag}`, "done.txt");
			put("done.txt", "yes");
			expect((await run(target(DONE_SAYS_YES))).reason).toContain("done.txt");
			git("update-index", `--no-${flag}`, "done.txt");
			git("checkout", "done.txt");
		}
	});

	it("sees a hidden file that was deleted", async () => {
		git("update-index", "--skip-worktree", "tests/a.test.ts");
		rmSync(join(repo, "tests/a.test.ts"));
		expect((await run(target(DONE_SAYS_YES))).reason).toContain("a.test.ts");
	});

	it("belongs to one roadmap file, whatever ids another one uses", async () => {
		commit({ "done.txt": "yes", "other.json": "{}" });
		await run(target(DONE_SAYS_YES));
		const [other] = await engine.states({
			filePath: join(repo, "other.json"),
			targets: [target(DONE_SAYS_YES)],
		});
		expect(other.state).toBe("not-run");
	});

	it("does not pass on a commit older than the start of the work", async () => {
		commit({ "done.txt": "yes" });
		const base = commit({ "done.txt": "no" });
		git("checkout", "-q", "HEAD~1");
		const check = { ...DONE_SAYS_YES, base };
		expect((await run(target(check))).reason).toContain("older than");
	});

	it("throws the result away when the tree or HEAD moves during the run", async () => {
		commit({ "done.txt": "yes" });
		const writes = { run: node("require('fs').writeFileSync('new.txt','')") };
		const commits = {
			run: ["git", "commit", "-q", "--allow-empty", "-m", "sneaked in"],
		};
		await allow(writes, commits);
		expect((await run(target(writes))).reason).toContain("new.txt");
		rmSync(join(repo, "new.txt"));
		expect((await run(target(commits))).reason).toContain("commit was made");
	});

	it("runs a failed check again only when asked, and counts the tries", async () => {
		await run(target(DONE_SAYS_YES));
		await run(target(DONE_SAYS_YES));
		expect(runs()).toBe(1);
		expect(await run(target(DONE_SAYS_YES), true)).toMatchObject({ tries: 2 });
		expect(runs()).toBe(2);
	});

	it("runs one command once for several nodes", async () => {
		commit({ "done.txt": "yes" });
		const answers = await engine.run(
			{
				filePath: roadmap,
				targets: ["a", "b", "c"].map((nodeId) =>
					target(DONE_SAYS_YES, { nodeId }),
				),
			},
			20_000,
		);
		expect(answers.map((a) => a.state)).toEqual(["passed", "passed", "passed"]);
		expect(runs()).toBe(1);
	});

	it("answers running after the wait and keeps the result for the next call", async () => {
		const slow = {
			run: node(
				"require('fs').appendFileSync('runs.log','x');setTimeout(()=>process.exit(1),600)",
			),
		};
		await allow(slow);
		const ask = (waitMs: number) =>
			engine.run({ filePath: roadmap, targets: [target(slow)] }, waitMs);
		expect((await ask(50))[0].state).toBe("running");
		expect((await ask(20_000))[0].state).toBe("failed");
		expect(runs()).toBe(1);
	});
});

describe("a pass and a tree that was edited since", () => {
	beforeEach(async () => {
		await allow(DONE_SAYS_YES);
		commit({ "done.txt": "yes" });
		expect((await run(target(DONE_SAYS_YES))).state).toBe("passed");
	});

	it.each([
		["a tracked file edited", () => put("done.txt", "no")],
		["a tracked file deleted", () => rmSync(join(repo, "done.txt"))],
		["a file added", () => put("new.txt", "")],
		[
			"an edit staged",
			() => {
				put("done.txt", "no");
				git("add", "-A");
			},
		],
	])("is no proof with %s, for a node to finish or a finished one", async (_, edit) => {
		edit();
		for (const done of [false, true]) {
			const t = target(DONE_SAYS_YES, { done });
			const expected = {
				state: "stale",
				reason: expect.stringContaining("uncommitted changes"),
			};
			expect(await state(t)).toMatchObject(expected);
			expect(await run(t)).toMatchObject(expected);
		}
		expect(runs()).toBe(1);
	});

	it("is none when git cannot read the tree", async () => {
		writeFileSync(join(repo, ".git", "index"), "broken");
		expect((await state(target(DONE_SAYS_YES))).state).toBe("unavailable");
	});

	it("counts again once the tree is as committed, the roadmap itself aside", async () => {
		put("done.txt", "no");
		git("checkout", "done.txt");
		put("plan.roadmap.json", '{"changed":true}');
		expect((await state(target(DONE_SAYS_YES))).state).toBe("passed");
	});

	it("still says on the card at which commit it was proven", async () => {
		put("done.txt", "no");
		const [card] = await engine.states({
			filePath: roadmap,
			targets: [target(DONE_SAYS_YES, { done: true })],
			forCard: true,
		});
		expect(card.state).toBe("passed");
	});
});

describe("your word", () => {
	it("holds while the node stays done, not after it is reopened", async () => {
		await allow(DONE_SAYS_YES);
		const request = { filePath: roadmap, targets: [target(DONE_SAYS_YES)] };
		expect(await engine.accept(request)).toBe(true);
		expect((await state(target(DONE_SAYS_YES, { done: true }))).state).toBe(
			"accepted",
		);
		expect((await state(target(DONE_SAYS_YES))).state).toBe("not-run");
	});

	it("is kept in a project where nothing is allowed, and allows nothing", async () => {
		const done = target(DONE_SAYS_YES, { done: true });
		await engine.accept({ filePath: roadmap, targets: [done] });
		expect((await state(done)).state).toBe("accepted");
		expect((await run(target(DONE_SAYS_YES))).state).toBe("needs-approval");
		expect(runs()).toBe(0);
	});
});

describe("files", () => {
	it("counts from the commit the node was started at", async () => {
		const base = git("rev-parse", "HEAD");
		const check = {
			files: { changed: ["src/**"], unchanged: ["tests/**"] },
			base,
		};
		await allow(check);
		expect((await run(target(check))).reason).toContain("no file matching src");
		commit({ "src/deep/a.ts": "1" });
		expect((await run(target(check))).state).toBe("passed");
		commit({ "tests/a.test.ts": "weaker" });
		expect(await run(target(check))).toMatchObject({
			state: "failed",
			reason: expect.stringContaining("tests/a.test.ts"),
		});
	});

	it("lets protected files stand as they were when corrected, and no later change", async () => {
		const base = git("rev-parse", "HEAD");
		const check: NodeCheck = {
			...DONE_SAYS_YES,
			files: { unchanged: ["tests/**", "done.*"] },
			base,
		};
		await allow(check);
		const corrected = commit({ "tests/a.test.ts": "right", "done.txt": "n" });
		expect(await run(target(check))).toMatchObject({
			state: "failed",
			changedFiles: ["tests/a.test.ts", "done.txt"],
		});
		check.corrections = [{ commit: corrected, files: [], reason: "typo" }];
		// The files may stand, but the command still has to pass.
		const failed = await run(target(check), true);
		expect(failed).toMatchObject({ state: "failed", exitCode: 3 });
		expect(failed.changedFiles).toBeUndefined();
		check.corrections.push({
			commit: commit({ "done.txt": "yes" }),
			files: [],
			reason: "again",
		});
		expect((await run(target(check))).state).toBe("passed");
		commit({ "tests/a.test.ts": "weaker" });
		expect(await run(target(check))).toMatchObject({
			state: "failed",
			changedFiles: ["tests/a.test.ts"],
		});
	});

	it("fails for a protected pattern that matches no file", async () => {
		const check = {
			files: { unchanged: ["test/**"] },
			base: git("rev-parse", "HEAD"),
		};
		await allow(check);
		expect((await run(target(check))).reason).toContain("no file in the");
	});

	it("does not count what another line of history changed", async () => {
		git("checkout", "-q", "-b", "side");
		commit({ "src/a.ts": "1" });
		git("checkout", "-q", "main");
		const base = commit({ "b.txt": "1" });
		git("checkout", "-q", "side");
		const check = { files: { changed: ["src/**"] }, base };
		await allow(check);
		expect((await run(target(check))).reason).toContain("does not build on");
	});

	it("sees a submodule move, whatever the repository says to ignore", async () => {
		const add = (id: string) =>
			git(
				"update-index",
				"--add",
				"--cacheinfo",
				`160000,${id.repeat(40)},part`,
			);
		add("a");
		git("commit", "-qm", "part");
		const base = git("rev-parse", "HEAD");
		git("config", "diff.ignoreSubmodules", "all");
		add("b");
		git("commit", "-qm", "part moved");
		mkdirSync(join(repo, "part"));
		const check = { files: { unchanged: ["part"] }, base };
		await allow(check);
		expect((await run(target(check))).reason).toContain("part changed");
	});

	it("fails without that commit", async () => {
		const check = { files: { unchanged: ["tests/**"] } };
		await allow(check);
		expect((await run(target(check))).reason).toContain("active status");
	});

	it("stays proven for a done node; an open one needs the current commit", async () => {
		const check = {
			files: { changed: ["src/**"] },
			base: git("rev-parse", "HEAD"),
		};
		await allow(check);
		commit({ "src/a.ts": "1" });
		await run(target(check));
		commit({ "b.txt": "1" });
		expect((await state(target(check))).state).toBe("stale");
		expect((await state(target(check, { done: true }))).state).toBe("passed");
	});

	it("does not hold later work against a done node when its command runs again", async () => {
		const check = {
			...DONE_SAYS_YES,
			files: { unchanged: ["tests/**"] },
			base: git("rev-parse", "HEAD"),
		};
		await allow(check);
		commit({ "done.txt": "yes" });
		await run(target(check));
		commit({ "tests/next.test.ts": "of the next phase" });
		expect((await run(target(check, { done: true }))).state).toBe("passed");
		commit({ "tests/more.test.ts": "1" });
		expect((await run(target(check))).state).toBe("failed");
	});
});

describe("a finished phase whose tests later work touches", () => {
	const start = async (more: Partial<NodeCheck> = {}) => {
		const check: NodeCheck = {
			files: { unchanged: ["tests/**"] },
			base: git("rev-parse", "HEAD"),
			...more,
		};
		await allow(DONE_SAYS_YES, check);
		const proven = commit({ "done.txt": "yes" });
		expect((await run(target(check))).state).toBe("passed");
		return { check, proven, done: () => target(check, { done: true }) };
	};

	it.each([
		["with a command", DONE_SAYS_YES],
		["without one", {}],
	])("asks again when one is changed, %s", async (_, more) => {
		const { check, proven, done } = await start(more);
		commit({ "tests/b.test.ts": "of the next phase" });
		expect((await run(done())).state).toBe("passed");
		const changed = commit({ "tests/a.test.ts": "weaker" });
		expect((await state(done())).state).toBe("stale");
		expect(await run(done())).toMatchObject({
			state: "failed",
			changedFiles: ["tests/a.test.ts"],
			changedSince: proven,
		});
		check.corrections = [{ commit: changed, files: [], reason: "typo" }];
		expect((await run(done(), true)).state).toBe("passed");
		// A file that came after the proof is another phase's.
		commit({ "tests/b.test.ts": "changed" });
		expect((await run(done())).state).toBe("passed");
		commit({ "tests/a.test.ts": "weaker still" });
		expect(await run(done())).toMatchObject({
			changedFiles: ["tests/a.test.ts"],
			changedSince: changed,
		});
	});

	it("asks again when one is deleted, and not once it is back", async () => {
		const { done } = await start(DONE_SAYS_YES);
		rmSync(join(repo, "tests/a.test.ts"));
		commit({ "done.txt": "no" });
		expect((await run(done())).changedFiles).toEqual(["tests/a.test.ts"]);
		commit({ "tests/a.test.ts": "strict" });
		// Back to its command, which later work broke.
		expect(await run(done())).toMatchObject({ state: "failed", exitCode: 3 });
		commit({ "done.txt": "yes" });
		expect((await run(done())).state).toBe("passed");
	});
});

describe("a finished phase that work goes on under", () => {
	it("has to hold in full again, not only its command", async () => {
		await allow(DONE_SAYS_YES);
		const check = {
			...DONE_SAYS_YES,
			files: { unchanged: ["tests/**"] },
			base: git("rev-parse", "HEAD"),
		};
		commit({ "done.txt": "yes" });
		expect((await run(target(check))).state).toBe("passed");
		commit({ "tests/b.test.ts": "of the next phase" });
		expect((await run(target(check, { done: true }))).state).toBe("passed");
		expect((await state(target(check))).state).toBe("stale");
		expect(await run(target(check))).toMatchObject({
			state: "failed",
			reason: expect.stringContaining("tests/b.test.ts changed"),
		});
	});
});

describe("a repository set up so that git looks away", () => {
	it("cannot swap a commit with git replace", async () => {
		const base = git("rev-parse", "HEAD");
		const check = { files: { unchanged: ["tests/**"] }, base };
		await allow(check);
		const weaker = commit({ "tests/a.test.ts": "weaker" });
		const swap = git("commit-tree", `${weaker}^{tree}`, "-m", "x");
		git("replace", base, swap);
		expect((await run(target(check))).state).toBe("failed");
	});

	it.skipIf(!isPosix)(
		"cannot hide a change of the same size and time",
		async () => {
			await allow(DONE_SAYS_YES);
			commit({ "done.txt": "not" });
			const past = new Date(2001, 0, 1);
			utimesSync(join(repo, "done.txt"), past, past);
			git("config", "core.trustctime", "false");
			git("config", "core.checkStat", "minimal");
			git("status");
			// git compares the time of change by the second.
			await new Promise((done) => setTimeout(done, 1100));
			put("done.txt", "yes");
			utimesSync(join(repo, "done.txt"), past, past);
			expect(git("status", "--porcelain")).toBe(""); // git itself is fooled
			expect(await run(target(DONE_SAYS_YES))).toMatchObject({
				state: "not-run",
				reason: expect.stringContaining("done.txt"),
			});
		},
	);

	it("still works with an honest filter of its own", async () => {
		await allow(DONE_SAYS_YES);
		commit({ "done.txt": "yes" });
		git("config", "filter.strip.clean", '"/v/.venv/bin/python" -m strip');
		expect((await run(target(DONE_SAYS_YES))).state).toBe("passed");
	});
});

describe("where", () => {
	it("runs in the worktree that has the node's branch", async () => {
		await allow(DONE_SAYS_YES);
		const tree = join(home, "tree");
		git("worktree", "add", "-q", "-b", "feat/a", tree);
		writeFileSync(join(tree, "done.txt"), "yes");
		execFileSync("git", ["commit", "-qam", "done"], { cwd: tree });
		const onBranch = target(DONE_SAYS_YES, { nodeId: "a", branch: "feat/a" });
		expect((await run(onBranch)).state).toBe("passed");
		expect((await run(target(DONE_SAYS_YES))).state).toBe("failed");
		git("worktree", "remove", "--force", tree);
		expect((await state(onBranch)).reason).toContain("not merged");
		git("merge", "-q", "feat/a");
		expect((await state(onBranch)).state).toBe("passed");
	});

	it.skipIf(!canSymlink)(
		"keeps cwd inside the project, also through a link",
		async () => {
			symlinkSync(home, join(repo, "out"));
			commit({});
			const check = { ...DONE_SAYS_YES, cwd: "out" };
			await allow(check);
			expect(await run(target(check))).toMatchObject({
				state: "failed",
				output: expect.stringContaining("leads out"),
			});
		},
	);

	it("is unavailable outside git and for an unsaved roadmap", async () => {
		const ask = async (filePath: string | null) =>
			(await engine.states({ filePath, targets: [target(DONE_SAYS_YES)] }))[0];
		expect((await ask(join(home, "x.json"))).state).toBe("unavailable");
		expect((await ask(null)).reason).toContain("save the roadmap");
	});

	it("is not fooled by a local branch named like the remote's", async () => {
		const check = { landedOn: "origin/main" };
		await allow(check);
		git("update-ref", "refs/remotes/origin/main", "HEAD");
		commit({ "a.txt": "1" });
		git("branch", "origin/main");
		expect((await run(target(check))).reason).toContain("not on origin/main");
	});

	it("does not check a remote-only branch in the wrong tree", async () => {
		await allow(DONE_SAYS_YES);
		git("checkout", "-q", "--detach");
		commit({ "a.txt": "1" });
		git("update-ref", "refs/remotes/origin/feat", "HEAD");
		git("checkout", "-q", "main");
		const there = target(DONE_SAYS_YES, { branch: "feat" });
		expect((await state(there)).reason).toContain("not merged");
	});

	it("takes no more checks at once than it can answer", async () => {
		const targets = Array.from({ length: 101 }, (_, i) =>
			target(DONE_SAYS_YES, { nodeId: `n${i}` }),
		);
		await allow(DONE_SAYS_YES);
		const answers = await engine.run({ filePath: roadmap, targets }, 1000);
		expect(answers[100].reason).toContain("at once");
		expect(runs()).toBe(0);
	});

	it("asks again by itself whether a commit has landed", async () => {
		const check = { landedOn: "release" };
		await allow(check);
		git("branch", "release");
		commit({ "a.txt": "1" });
		expect((await run(target(check))).state).toBe("failed");
		git("branch", "-f", "release");
		const landed = await run(target(check));
		expect(landed.state).toBe("passed");
		expect(landed.tries).toBeUndefined();
	});

	it("checks that the commit is on a branch", async () => {
		const check = { landedOn: "release" };
		await allow(check);
		git("branch", "release");
		expect((await run(target(check))).state).toBe("passed");
		commit({ "a.txt": "1" });
		expect((await run(target(check))).reason).toContain("not on release");
	});
});

describe("the command", () => {
	it("gets no shell, no input and none of git's variables", async () => {
		const check = { run: node("process.exit(process.argv[1]==='$(id)'?0:1)") };
		check.run.push("$(id)");
		await allow(check);
		expect((await run(target(check))).state).toBe("passed");
	});

	it("is killed with everything it started at its deadline", async () => {
		const mark = join(home, "survived");
		const child = `setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(mark)},''),2500)`;
		const check = {
			run: node(
				`require('child_process').spawn('node',['-e',${JSON.stringify(child)}]);setInterval(()=>{},1000)`,
			),
			timeoutSec: 1,
		};
		await allow(check);
		expect((await run(target(check))).reason).toContain("stopped after 1 s");
		await new Promise((done) => setTimeout(done, 2000));
		expect(existsSync(mark)).toBe(false);
	});

	it("is stopped when the app quits, with those that wait, and that is no result", async () => {
		const mark = (name: string) => join(home, name);
		const late = (name: string) => ({
			run: node(
				`setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(mark(name))},''),1200)`,
			),
		});
		const checks = [late("running"), late("waiting")];
		await allow(...checks);
		const targets = checks.map((check, i) =>
			target(check, { nodeId: `n${i}` }),
		);
		await engine.run({ filePath: roadmap, targets }, 300);
		killRunningChecks();
		await new Promise((done) => setTimeout(done, 1700));
		for (const name of ["running", "waiting"])
			expect(existsSync(mark(name))).toBe(false);
		const not = {
			state: "not-run",
			reason: expect.stringContaining("was closing"),
		};
		expect(await engine.states({ filePath: roadmap, targets })).toMatchObject([
			not,
			not,
		]);
		engine = new CheckEngine(() => [roadmap]); // started again
		expect((await run(targets[0])).state).toBe("passed");
	});

	it("says so when it does not exist", async () => {
		const check = { run: ["no-such-program-here"] };
		await allow(check);
		expect(await run(target(check))).toMatchObject({
			state: "failed",
			reason: expect.stringContaining("no program no-such-program-here"),
		});
	});
});
