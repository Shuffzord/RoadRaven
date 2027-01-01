// tests/release/release.test.ts
//
// `bun run release` (scripts/release.ts). The text functions are checked
// directly. The command itself runs on a small fixture repo with a real git
// and a real bump-version.ts; every other program is faked and recorded.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	artifactProblems,
	type Context,
	type Exec,
	forbiddenInRehearsal,
	parseArgs,
	rehearsalEnv,
	rehearse,
	runSteps,
	spawnCommand,
} from "../../scripts/release.ts";
import { expectedAssets } from "../../scripts/release-assets.ts";
import {
	changelogSection,
	compareVersions,
	dateChangelog,
	packProblems,
	parseStageId,
	releaseNotes,
	replacePins,
	serverJsonProblems,
} from "../../scripts/release-text.ts";

const ROOT = resolve(__dirname, "../..");

const CHANGELOG = `# Changelog

## [Unreleased]

### Fixed

- **The pane reads
  once.** Second line of
  the same item.
- Another item.

## [1.2.3] - 2026-01-01

### Added

- Old text.
`;

describe("versions and arguments", () => {
	it("compares by number, not by text", () => {
		expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
		expect(compareVersions("0.9.4", "0.9.10")).toBeLessThan(0);
		expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
		expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
	});

	it("takes stable versions only and knows no flag that skips a question", () => {
		for (const bad of ["1.2", "v1.2.3", "1.2.3-rc.1", ""]) expect(() => parseArgs([bad])).toThrow("stable version");
		for (const flag of ["--yes", "-y", "--artifacts"]) expect(() => parseArgs(["1.2.3", flag])).toThrow("not understood");
		expect(parseArgs(["1.2.3"]).rehearsal).toBe(false);
		expect(parseArgs(["1.2.3", "--rehearse"]).rehearsal).toBe(true);
	});

	it("asks for macOS files only after 0.9.5, the last release without them", () => {
		expect(expectedAssets("0.9.5").filter((a) => a.includes("macos"))).toEqual([]);
		expect(expectedAssets("0.9.6").filter((a) => a.includes("macos"))).toEqual([
			"macos-arm64-RoadRaven.dmg",
			"stable-macos-arm64-RoadRaven.app.tar.zst",
			"stable-macos-arm64-update.json",
			"macos-x64-RoadRaven.dmg",
			"stable-macos-x64-RoadRaven.app.tar.zst",
			"stable-macos-x64-update.json",
		]);
	});
});

describe("changelog", () => {
	it("cuts one section and stops at the next version", () => {
		const section = changelogSection(CHANGELOG, "Unreleased");
		expect(section).toMatch(/^### Fixed/);
		expect(section).toMatch(/Another item\.$/);
		expect(changelogSection(CHANGELOG, "1.2.3")).toBe("### Added\n\n- Old text.");
		expect(changelogSection(CHANGELOG, "1.2")).toBeNull();
	});

	it("dates Unreleased, or the version's own heading when it is there", () => {
		const dated = dateChangelog(CHANGELOG, "1.3.0", "2026-02-02");
		expect(dated).toContain("## [1.3.0] - 2026-02-02\n\n### Fixed");
		expect(dated).toContain("## [1.2.3] - 2026-01-01");
		expect(dateChangelog(dated, "1.3.0", "2026-02-03")).toContain("## [1.3.0] - 2026-02-03\n");
	});

	it("renders notes with joined lines and the update steps for plugin users", () => {
		const notes = releaseNotes(dateChangelog(CHANGELOG, "1.3.0", "2026-02-02"), "1.3.0", "o/r");
		expect(notes).toMatch(/^## RoadRaven v1\.3\.0\n/);
		expect(notes).toContain("- **The pane reads once.** Second line of the same item.\n- Another item.\n");
		expect(notes).not.toContain("Old text");
		expect(notes).toContain("**Already on the plugin?**");
		expect(notes).toContain("/plugin marketplace update roadraven");
		expect(notes).toContain("@roadraven/mcp@1.3.0");
		expect(notes).toContain("compare/v1.2.3...v1.3.0");
	});
});

describe("version pins in the docs", () => {
	it.each([
		"npx -y @roadraven/mcp@0.9.4 init",
		"`$env:ROADRAVEN_VERSION = 'v0.9.4'` before the one-liner.",
		"a version with `ROADRAVEN_VERSION=v0.9.4` in front of `sh`.",
		"> **Alpha (v0.9.4).** Core editing works today.",
		"| Shipped as of v0.9.4 | Next |",
		"> Every command below pins the exact version, `0.9.4`. Pin the version",
	])("moves %s", (line) => {
		expect(replacePins(line, "0.9.4", "0.9.5")).toEqual({ text: line.replace("0.9.4", "0.9.5"), left: [] });
	});

	it.each([
		"Since v0.9.4 the plugin runs the app's server.",
		"fixed in **v0.9.4**",
		"v0.9.4 or later",
		"Since 0.9.4 the plugin does not download the server.",
		"Requires RoadRaven 0.9.4 or later",
	])("leaves %s and reports it", (line) => {
		expect(replacePins(line, "0.9.4", "0.9.5")).toEqual({ text: line, left: [line] });
	});

	it.each(["v0.9.40", "@roadraven/mcp@0.9.4-beta.1", "10.0.9.4", "v0.9.3"])("does not mistake %s for the version", (line) => {
		expect(replacePins(line, "0.9.4", "0.9.5")).toEqual({ text: line, left: [] });
	});

	// The prose of today's docs: a new kind of pin must be taught to replacePins.
	it("moves every pin of the current README and docs, and only the pins", () => {
		const version = JSON.parse(readFileSync(join(ROOT, "packages/desktop/package.json"), "utf8")).version;
		for (const file of ["README.md", "docs/index.md", "docs/mcp-install.md"]) {
			const { text } = replacePins(readFileSync(join(ROOT, file), "utf8"), version, "999.0.0");
			expect(text).toContain("@roadraven/mcp@999.0.0");
			expect(text).not.toMatch(new RegExp(`(@roadraven/mcp@|VERSION ?= ?'?v|as of v)${version.replaceAll(".", "\\.")}\\b`));
		}
	});
});

// Lines of the v0.9.4 run's "Publish @roadraven/mcp to npm" log.
const STAGE_LOG = `2026-12-30T14:15:10.1919820Z ##[group]Run npm stage publish --access public --provenance --loglevel verbose
2026-12-30T14:15:10.6109074Z npm verbose argv "stage" "publish" "--access" "public" "--provenance"
2026-12-30T14:15:16.2722059Z npm http fetch POST 201 https://registry.npmjs.org/-/stage/package/@roadraven%2fmcp 1616ms
2026-12-30T14:15:16.2722922Z npm notice stage package @roadraven/mcp@0.9.4 has been staged with tag latest
2026-12-30T14:15:16.2724020Z + @roadraven/mcp@0.9.4 (staged with id 7f2e5aa1-b7c6-4a59-b1c5-e9cf3bed9469)
2026-12-30T14:15:16.3000000Z npm verbose exit 0`;

describe("npm and the MCP Registry", () => {
	it("finds the stage id of this version only", () => {
		expect(parseStageId(STAGE_LOG, "0.9.4")).toBe("7f2e5aa1-b7c6-4a59-b1c5-e9cf3bed9469");
		expect(parseStageId(STAGE_LOG, "0.9.5")).toBeNull();
		expect(parseStageId("npm error code E404", "0.9.4")).toBeNull();
	});

	const pack = (id: string, ...paths: string[]) => JSON.stringify([{ id, files: paths.map((path) => ({ path })) }]);

	const BUILT = ["dist/index.js", "dist/host.js", "dist/web/index.html", "package.json"];

	it("refuses a tarball without the server, with extra files or at another version", () => {
		expect(packProblems(pack("@roadraven/mcp@1.0.0", ...BUILT, "dist/web/assets/main-1a.js", "README.md"), "1.0.0")).toEqual([]);
		expect(packProblems(pack("@roadraven/mcp@1.0.0", ...BUILT.slice(1)), "1.0.0")).toEqual(["the tarball has no dist/index.js"]);
		expect(packProblems(pack("@roadraven/mcp@0.9.0", ...BUILT, ".env"), "1.0.0")).toHaveLength(2);
	});

	it("checks the real server.json", () => {
		const json = (file: string) => JSON.parse(readFileSync(join(ROOT, "plugins/claude-code", file), "utf8"));
		const server = json("server.json");
		expect(serverJsonProblems(server, json("package.json"), server.version)).toEqual([]);
		expect(serverJsonProblems({ ...server, description: "x".repeat(101) }, json("package.json"), server.version)).toHaveLength(1);
		expect(serverJsonProblems(server, json("package.json"), "999.0.0")).toHaveLength(2);
	});
});

describe("on a fixture repo", () => {
	const FILES = [
		".gitattributes",
		"scripts/bump-version.ts",
		"packages/desktop/package.json",
		"packages/core/package.json",
		"plugins/claude-code/package.json",
		"plugins/claude-code/.claude-plugin/plugin.json",
		"plugins/claude-code/server.json",
		"plugins/claude-code/README.md",
		"plugins/roadraven-hud/.claude-plugin/plugin.json",
		".claude-plugin/marketplace.json",
		"README.md",
		"docs/index.md",
		"docs/mcp-install.md",
	];
	const current: string = JSON.parse(readFileSync(join(ROOT, "packages/desktop/package.json"), "utf8")).version;
	// Higher than any current version: a rehearsal runs this test at 99.0.0.
	const NEXT = "999.0.0";
	const BRANCH = `chore/release-${NEXT}`;

	let temp: string;
	let repo: string;
	let origin: string;
	let calls: string[];
	let answers: { cmd: string; cwd: string; env: Record<string, string | undefined> }[];
	/** Commands that fail, by their first words. */
	let failing: string[];
	/** What the outside world looks like: GitHub, npm and the MCP Registry. */
	let world: { npm: string; registry: string; notes: string; pull: { state: string; merged_at: string | null; merge_commit_sha: string; head: { sha: string } } | null };

	const git = (dir: string, ...args: string[]) => {
		const { status, stdout, stderr } = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
		if (status !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
		return stdout.trim();
	};
	const refs = (dir: string) => git(dir, "for-each-ref", "--format=%(refname) %(objectname)");
	const PUBLIC = /^(git push|gh api -X|npm (stage (approve|publish)|publish)|mcp-publisher (login|publish))/;
	const publicCalls = () => calls.filter((c) => PUBLIC.test(c)).map((c) => c.split(" ").slice(0, 5).join(" "));

	const ok = (value: unknown = "") => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });
	const succeededRun = { id: 1, status: "completed", conclusion: "success", html_url: "https://run" };

	function changeWorld(line: string, argv: string[]): void {
		if (line.startsWith("gh api -X POST")) {
			world.pull = { number: 7, state: "open", html_url: "https://pull", merged_at: null, merge_commit_sha: "", head: { sha: git(origin, "rev-parse", BRANCH) } } as typeof world.pull;
		} else if (line.startsWith("gh api -X PUT") && world.pull) {
			git(origin, "update-ref", "refs/heads/master", world.pull.head.sha);
			Object.assign(world.pull, { state: "closed", merged_at: "now", merge_commit_sha: world.pull.head.sha });
		} else if (line.startsWith("gh api -X PATCH")) {
			world.notes = readFileSync(String(argv.at(-1)).replace("body=@", ""), "utf8");
		} else if (line.startsWith("npm stage approve 7f2e5aa1-")) world.npm = NEXT;
		else if (line === "mcp-publisher publish") world.registry = NEXT;
	}

	function answer(line: string): unknown {
		const known: [RegExp, () => unknown][] = [
			[/\/pulls\?/, () => (world.pull ? [world.pull] : [])],
			[/\/workflows\/.*\/runs\?/, () => ({ workflow_runs: [succeededRun] })],
			[/\/runs\/1\/jobs/, () => ({ jobs: [{ id: 2, name: "Publish @roadraven/mcp to npm" }] })],
			[/\/jobs\/2\/logs/, () => STAGE_LOG.replaceAll("@0.9.4", `@${NEXT}`)],
			[/\/releases\/tags\//, () => ({ id: 5, body: world.notes })],
			[/^npm pack/, () => [{ id: `@roadraven/mcp@${NEXT}`, files: ["package.json", "dist/index.js", "dist/host.js", "dist/web/index.html"].map((path) => ({ path })) }]],
		];
		return known.find(([pattern]) => pattern.test(line))?.[1]() ?? "";
	}

	// Real git (on the fixture and its local origin) and real bump-version.ts, nothing else.
	const exec: Exec = async (argv, options) => {
		const line = argv.join(" ");
		calls.push(line);
		answers.push({ cmd: line, cwd: options.cwd, env: options.env });
		if (failing.some((f) => line.startsWith(f))) return { code: 1, stdout: "", stderr: "it failed" };
		// As the real gh does: a job's log has colour codes.
		if (/\/logs/.test(line) && !argv.includes("--allow-escape-sequences")) return { code: 1, stdout: "", stderr: "the response contains terminal escape sequences" };
		if (argv[0] === "git" || line.startsWith("bun scripts/bump-version.ts")) return spawnCommand(argv, options);
		changeWorld(line, argv);
		return ok(answer(line));
	};

	const context = (over: Partial<Context> = {}): Context => ({
		version: NEXT,
		dir: repo,
		rehearsal: false,
		env: process.env,
		exec,
		ask: () => true,
		sleep: async () => undefined,
		log: () => undefined,
		...over,
	});
	const results = async (ctx: Context) => Object.fromEntries((await runSteps(ctx)).map((r) => [r.name, r.result]));

	const publicState = (url: string): unknown => {
		if (url.endsWith("/releases/latest")) return { tag_name: `v${current}` };
		if (url.includes("/releases/tags/v")) return { assets: expectedAssets(url.split("/tags/v")[1]).map((name) => ({ name })) };
		if (url.includes("registry.npmjs.org")) return { "dist-tags": { latest: world.npm } };
		const server = { name: "io.github.Shuffzord/roadraven", version: world.registry };
		return { servers: [{ server, _meta: { "io.modelcontextprotocol.registry/official": { isLatest: true } } }] };
	};

	beforeEach(() => {
		temp = mkdtempSync(join(tmpdir(), "rr-release-test-"));
		// Where os.tmpdir() looks, per system: the command's own temp dirs go too.
		for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temp);
		repo = join(temp, "repo");
		origin = join(temp, "origin.git");
		calls = [];
		answers = [];
		failing = [];
		world = { npm: current, registry: current, notes: "", pull: null };
		for (const file of FILES) {
			mkdirSync(dirname(join(repo, file)), { recursive: true });
			cpSync(join(ROOT, file), join(repo, file));
		}
		for (const page of ["demo", "view"]) {
			mkdirSync(join(repo, "docs", page));
			writeFileSync(join(repo, "docs", page, "index.html"), page);
		}
		writeFileSync(join(repo, "CHANGELOG.md"), CHANGELOG);
		git(repo, "init", "--initial-branch=master");
		for (const [key, value] of [["user.name", "t"], ["user.email", "t@localhost"], ["commit.gpgsign", "false"], ["tag.gpgsign", "false"]]) git(repo, "config", key, value);
		git(repo, "add", ".");
		git(repo, "commit", "-m", "start");
		git(repo, "tag", `v${current}`);
		git(temp, "clone", "--bare", repo, origin);
		git(repo, "remote", "add", "origin", origin);
		vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(publicState(url))));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
	});

	it("releases, asking before each step that cannot be taken back", async () => {
		const questions: string[] = [];
		const rows = await runSteps(context({ ask: (q) => questions.push(`${publicCalls().length} ${q}`) > 0 }));
		expect(rows.filter((r) => r.result !== "PASS")).toEqual([]);
		expect(publicCalls()).toEqual([
			`git push origin ${BRANCH}:refs/heads/${BRANCH}`,
			"gh api -X POST repos/Shuffzord/RoadRaven/pulls",
			"gh api -X PUT repos/Shuffzord/RoadRaven/pulls/7/merge",
			`git push origin refs/tags/v${NEXT}`,
			"npm stage approve 7f2e5aa1-b7c6-4a59-b1c5-e9cf3bed9469",
			"mcp-publisher login github",
			"mcp-publisher publish",
			"gh api -X PATCH repos/Shuffzord/RoadRaven/releases/5",
		]);
		// The number is how many public commands had run when the question came.
		expect(questions).toEqual([/^2 CI is green\. Merge/, /^3 Tag /, /^4 Approve /, /^5 Publish /].map((q) => expect.stringMatching(q)));
		expect(git(origin, "rev-parse", `v${NEXT}`)).toBe(git(origin, "rev-parse", "master"));
		expect(git(origin, "log", "-1", "--format=%s", "master")).toBe(`chore(release): bump version to ${NEXT}`);
		expect(git(origin, "show", "master:README.md")).toContain(`@roadraven/mcp@${NEXT}`);
		expect(git(origin, "show", "master:CHANGELOG.md")).toMatch(/## \[999\.0\.0\] - \d{4}-\d\d-\d\d\n\n### Fixed/);
		expect(world.notes).toContain("Another item.");
	}, 60_000);

	it("rebuilds the demo and the viewer page, and releases what changed", async () => {
		const building: Exec = async (argv, options) => {
			const page = /^bun run (demo|view):build$/.exec(argv.join(" "))?.[1];
			if (page) writeFileSync(join(options.cwd, "docs", page, "new.js"), page);
			return exec(argv, options);
		};
		await runSteps(context({ exec: building }));
		expect(git(origin, "log", "-1", "--format=%s", "master")).toBe("chore(demo): rebuild");
		for (const page of ["demo", "view"]) expect(git(origin, "show", `master:docs/${page}/new.js`)).toBe(page);
	}, 60_000);

	it("runs the Claude Code pane tests, which `verify` does not", async () => {
		await runSteps(context());
		expect(calls).toContain("claude plugin test plugins/roadraven-hud");
		expect(existsSync(join(ROOT, "plugins/roadraven-hud/hooks/register.test.ts"))).toBe(true);
	}, 60_000);

	it("runs every check for a version that was bumped on master beforehand", async () => {
		await spawnCommand(["bun", "scripts/bump-version.ts", NEXT], { cwd: repo, env: process.env });
		git(repo, "commit", "-am", "chore: next version");
		git(repo, "push", origin, "master");
		expect(await results(context())).toMatchObject({ preflight: "PASS", checks: "PASS", commit: "PASS", tag: "PASS", verify: "PASS" });
	}, 60_000);

	it("goes on where it stopped and repeats nothing public", async () => {
		failing = ["bun run verify"];
		expect(await results(context())).toMatchObject({ checks: "FAIL", commit: "-", npm: "-" });
		expect(publicCalls()).toEqual([]);

		failing = ["npm stage approve"];
		expect(await results(context())).toMatchObject({ "release branch": "DONE", checks: "PASS", tag: "PASS", npm: "FAIL", "MCP Registry": "-" });

		failing = [];
		calls = [];
		expect(await results(context())).toMatchObject({ checks: "DONE", merge: "DONE", tag: "DONE", npm: "PASS", "MCP Registry": "PASS", verify: "PASS" });
		expect(publicCalls()).toEqual(["npm stage approve 7f2e5aa1-b7c6-4a59-b1c5-e9cf3bed9469", "mcp-publisher login github", "mcp-publisher publish", "gh api -X PATCH repos/Shuffzord/RoadRaven/releases/5"]);

		calls = [];
		expect(await results(context())).toMatchObject({ npm: "DONE", "MCP Registry": "DONE", "release notes": "DONE" });
		expect(publicCalls()).toEqual([]);
	}, 60_000);

	it.each([
		["no terminal", null, "needs a person at a terminal"],
		["a no", false, "you said no"],
	])("stops before the merge on %s and prints the command", async (_name, reply, reason) => {
		const row = (await runSteps(context({ ask: () => reply }))).find((r) => r.result === "FAIL");
		expect(row).toMatchObject({ name: "merge", detail: expect.stringContaining(reason) });
		expect(row?.detail).toContain("gh api -X PUT");
		expect(world.pull?.merged_at).toBeNull();
	}, 60_000);

	it("reports every preflight problem at once", async () => {
		git(repo, "switch", "-c", "feature");
		writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n");
		failing = ["mcp-publisher", "npm whoami"];
		git(origin, "tag", "v0.0.1");
		const lines: string[] = [];
		const [row] = await runSteps(context({ version: "0.0.1", log: (l) => lines.push(l) }));
		expect(row.result).toBe("FAIL");
		const report = lines.join("\n");
		for (const problem of ["has changes", "you are on feature", "is lower than", "already on origin", "CHANGELOG.md has no text", "mcp-publisher --help", "npm whoami"]) {
			expect(report).toContain(problem);
		}
	}, 60_000);

	it("rehearses every step, publishes nothing and leaves the repo alone", async () => {
		const [before, originBefore] = [refs(repo), refs(origin)];
		const lines: string[] = [];
		const env = { ...process.env, GH_TOKEN: "x", NPM_TOKEN: "x", NODE_AUTH_TOKEN: "x" };
		const rows = await rehearse(context({ env, log: (l) => lines.push(l), ask: () => expect.fail("a rehearsal asks nothing") }));
		expect(rows.filter((r) => r.result !== "PASS").map((r) => `${r.name}: ${r.result}`)).toEqual(["CI: SKIP", "Release workflow: SKIP", "verify: SKIP"]);

		// The only pushes went to the bare repo of the rehearsal, from its clone.
		const publicOnes = answers.filter((a) => PUBLIC.test(a.cmd));
		expect(publicOnes.map((a) => a.cmd)).toEqual([`git push origin ${BRANCH}:refs/heads/${BRANCH}`, "git push origin master", `git push origin refs/tags/v${NEXT}`]);
		for (const { cwd } of publicOnes) expect(cwd).toContain("rr-release-rehearsal-");
		expect(refs(repo)).toBe(before);
		expect(refs(origin)).toBe(originBefore);
		expect(git(repo, "status", "--porcelain")).toBe("");

		const inClone = answers.filter((a) => a.cwd.includes("rr-release-rehearsal-"));
		expect(inClone.length).toBeGreaterThan(20);
		for (const { env } of inClone) expect(Object.keys(env).filter((k) => /TOKEN/.test(k))).toEqual([]);
		for (const command of ["gh api -X POST", "gh api -X PUT", "git push origin refs/tags/", "npm stage approve", "mcp-publisher publish", "gh api -X PATCH"]) {
			expect(lines.join("\n")).toContain(`REHEARSAL: would run: ${command}`);
		}
	}, 60_000);

	it("a rehearsal refuses every command that could publish", () => {
		for (const line of [
			"npm publish",
			"npm publish --dry-run",
			"npm stage approve 1",
			"npm stage publish",
			"mcp-publisher login github",
			"mcp-publisher publish",
			"gh api user",
			"gh release edit v1",
			"git push https://github.com/o/r master",
			"git --git-dir x push upstream v1",
			"git push --tags",
		]) {
			expect(forbiddenInRehearsal(line.split(" ")), line).toContain("must not run");
		}
		for (const line of ["npm pack --dry-run --json", "git push origin master", "mcp-publisher validate", "bun run verify"]) {
			expect(forbiddenInRehearsal(line.split(" ")), line).toBeNull();
		}
	});

	it("a rehearsal's commands get no token and no saved login", () => {
		const env = rehearsalEnv({ PATH: "p", GITHUB_TOKEN: "1", ACTIONS_ID_TOKEN_REQUEST_URL: "2", "npm_config_//registry.npmjs.org/:_authToken": "3", SSH_AUTH_SOCK: "4" }, temp);
		expect(env.PATH).toBe("p");
		expect(Object.values(env)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^[1-4]$/)]));
		for (const key of ["NPM_CONFIG_USERCONFIG", "GH_CONFIG_DIR", "CLAUDE_CONFIG_DIR"]) expect(env[key]).toContain(temp);
	});

	describe("built release files", () => {
		let dir: string;
		const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
		const sum = () => {
			const lines = expectedAssets(NEXT).filter((n) => n !== "SHA256SUMS").map((n) => `${createHash("sha256").update(readFileSync(join(dir, n))).digest("hex")}  ${n}`);
			write("SHA256SUMS", `${lines.join("\n")}\n`);
		};
		beforeEach(() => {
			dir = join(temp, "artifacts");
			mkdirSync(dir);
			for (const name of expectedAssets(NEXT)) write(name, name.endsWith("update.json") ? JSON.stringify({ version: NEXT }) : name);
			sum();
		});

		it("pass when complete", async () => {
			expect(await artifactProblems(dir, NEXT)).toEqual([]);
		});

		it("fail on a missing file, a wrong version and a wrong checksum", async () => {
			write("stable-win-x64-update.json", JSON.stringify({ version: "1.0.0" }));
			sum();
			expect(await artifactProblems(dir, NEXT)).toEqual([`stable-win-x64-update.json: version 1.0.0, not ${NEXT}`]);
			write("macos-x64-RoadRaven.dmg", "changed after hashing");
			expect(await artifactProblems(dir, NEXT)).toContain("macos-x64-RoadRaven.dmg: SHA256SUMS has another hash");
			rmSync(join(dir, "macos-x64-RoadRaven.dmg"));
			expect(await artifactProblems(dir, NEXT)).toEqual(["missing: macos-x64-RoadRaven.dmg"]);
		});
	});
});
