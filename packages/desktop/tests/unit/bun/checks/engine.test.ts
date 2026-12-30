// Node checks against real git repositories (docs/node-proof.md).
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NodeCheck } from "../../../../../../packages/core/src/check";
import type { CheckTarget } from "../../../../../../shared/checks";
import { CheckEngine } from "../../../../src/bun/checks/engine";

let home: string;
let repo: string;
let roadmap: string;
let engine: CheckEngine;
const xdg = process.env.XDG_CONFIG_HOME;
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

beforeEach(() => {
	home = realpathSync(mkdtempSync(join(tmpdir(), "rr-checks-")));
	process.env.XDG_CONFIG_HOME = join(home, "config");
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
	if (xdg === undefined) delete process.env.XDG_CONFIG_HOME;
	else process.env.XDG_CONFIG_HOME = xdg;
	rmSync(home, { recursive: true, force: true });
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
		writeFileSync(join(home, "config", "RoadRaven", "checks.json"), "{oops");
		expect((await state(target(DONE_SAYS_YES))).state).toBe("needs-approval");
	});

	it("lets no file of the project stand in for a program or a library", async () => {
		const mark = join(home, "ran");
		const fake = `#!/bin/sh\ntouch ${mark}\n`;
		for (const name of ["git", "node", "gh"])
			writeFileSync(join(repo, name), fake, { mode: 0o755 });
		commit({});
		const { PATH } = process.env;
		process.env.PATH = `.:${PATH}`;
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
	});

	it("does not start a program the repository's config names", async () => {
		const mark = join(home, "ran");
		git("config", "core.fsmonitor", `touch ${mark}`);
		git("config", "diff.external", `touch ${mark}`);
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

	it("fails for a protected pattern that matches no file", async () => {
		const check = {
			files: { unchanged: ["test/**"] },
			base: git("rev-parse", "HEAD"),
		};
		await allow(check);
		expect((await run(target(check))).reason).toContain("no file in the");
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

	it("keeps cwd inside the project, also through a link", async () => {
		symlinkSync(home, join(repo, "out"));
		commit({});
		const check = { ...DONE_SAYS_YES, cwd: "out" };
		await allow(check);
		expect(await run(target(check))).toMatchObject({
			state: "failed",
			output: expect.stringContaining("leads out"),
		});
	});

	it("is unavailable outside git and for an unsaved roadmap", async () => {
		const ask = async (filePath: string | null) =>
			(await engine.states({ filePath, targets: [target(DONE_SAYS_YES)] }))[0];
		expect((await ask(join(home, "x.json"))).state).toBe("unavailable");
		expect((await ask(null)).reason).toContain("save the roadmap");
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

	it("says so when it does not exist", async () => {
		const check = { run: ["no-such-program-here"] };
		await allow(check);
		expect(await run(target(check))).toMatchObject({
			state: "failed",
			reason: expect.stringContaining("ENOENT"),
		});
	});
});
