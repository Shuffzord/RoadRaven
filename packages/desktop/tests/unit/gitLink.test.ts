import { describe, expect, it } from "vitest";
import {
	applyGitPatch,
	pullRequestPatch,
	pullRequestUrl,
	readGitLink,
} from "../../../../packages/core/src/gitLink";
import type { GitLink } from "../../../../packages/core/src/schema";

const PR_URL = "https://github.com/Shuffzord/StockStrategiest/pull/209";
const REPO = "Shuffzord/StockStrategiest";
const OTHER_PR_URL = "https://github.com/acme/other/pull/300";

describe("readGitLink", () => {
	it("returns undefined when there is nothing to read", () => {
		expect(readGitLink({})).toBeUndefined();
		expect(readGitLink({ git: {} })).toBeUndefined();
		expect(readGitLink({ metadata: {} })).toBeUndefined();
		expect(readGitLink({ metadata: { priority: "next" } })).toBeUndefined();
	});

	it("uses node.git and ignores metadata entirely", () => {
		const metadata = { branch: "old", pr: 1, head: "aaaaaaa", pr_url: PR_URL };
		expect(readGitLink({ git: { branch: "new" }, metadata })).toEqual({
			branch: "new",
		});
		expect(readGitLink({ git: {}, metadata })).toBeUndefined();
	});

	it.each([
		["branch", { branch: "feat/web-push" }, { branch: "feat/web-push" }],
		["pr as a number", { pr: 209 }, { pr: 209 }],
		["pr as a numeric string", { pr: "209" }, { pr: 209 }],
		["head", { head: "bb7a311e" }, { head: "bb7a311e" }],
		["pr_url", { pr_url: PR_URL }, { repo: REPO, pr: 209 }],
		[
			"pr_url with a sub-page",
			{ pr_url: `${PR_URL}/files?w=1#diff` },
			{ repo: REPO, pr: 209 },
		],
		[
			"every key together",
			{ branch: "b", pr: "209", head: "bb7a311e", pr_url: PR_URL },
			{ repo: REPO, branch: "b", pr: 209, head: "bb7a311e" },
		],
	])("reads legacy %s", (_name, metadata, expected) => {
		expect(readGitLink({ metadata })).toEqual(expected);
	});

	it.each([
		["pr: text", { pr: "abc" }],
		["pr: empty string", { pr: "" }],
		["pr: zero", { pr: 0 }],
		["pr: negative", { pr: -3 }],
		["pr: fraction", { pr: 1.5 }],
		["pr: null", { pr: null }],
		["pr: beyond safe integers", { pr: "99999999999999999999" }],
		["head: not hex", { head: "not hex" }],
		["head: too short", { head: "abc123" }],
		["pr_url: other host", { pr_url: "https://gitlab.com/a/b/pull/1" }],
		[
			"pr_url: GitHub only in the path",
			{ pr_url: "https://evil.example/github.com/a/b/pull/1" },
		],
		["pr_url: an issue", { pr_url: "https://github.com/a/b/issues/1" }],
		["pr_url: pull request 0", { pr_url: "https://github.com/a/b/pull/0" }],
		["pr_url: not a string", { pr_url: 209 }],
	])("skips an unusable %s and still reads the branch", (_name, bad) => {
		expect(readGitLink({ metadata: bad })).toBeUndefined();
		expect(readGitLink({ metadata: { ...bad, branch: "b" } })).toEqual({
			branch: "b",
		});
	});

	it("skips an unusable branch and still reads the other keys", () => {
		for (const branch of ["", "two words", ["a", "b"], 7]) {
			expect(readGitLink({ metadata: { branch, pr: 5 } })).toEqual({ pr: 5 });
		}
	});

	it("falls back to pr_url for the number when pr is unusable", () => {
		expect(readGitLink({ metadata: { pr: "abc", pr_url: PR_URL } })).toEqual({
			repo: REPO,
			pr: 209,
		});
	});

	it("uses pr and omits the repo when pr and pr_url disagree", () => {
		expect(readGitLink({ metadata: { pr: 210, pr_url: PR_URL } })).toEqual({
			pr: 210,
		});
	});

	it("does not read phase2_branch, commit, commits or state", () => {
		const metadata = {
			phase2_branch: "b",
			commit: "bb7a311e",
			commits: ["bb7a311e"],
			state: "open",
		};
		expect(readGitLink({ metadata })).toBeUndefined();
	});
});

describe("applyGitPatch — which legacy metadata keys go", () => {
	it("drops the legacy keys whose values made up the link", () => {
		const metadata = { branch: "feat/x", pr: "209", pr_url: PR_URL, other: 1 };
		expect(applyGitPatch({ metadata }, { head: "abcdef1" })).toEqual({
			ok: true,
			git: { repo: REPO, branch: "feat/x", pr: 209, head: "abcdef1" },
			metadata: { other: 1 },
		});
	});

	it("keeps every metadata key when the node already has git", () => {
		const metadata = { branch: "release-train", head: "Alice", other: 1 };
		expect(
			applyGitPatch({ git: { pr: 5 }, metadata }, { head: "abcdef1" }),
		).toEqual({
			ok: true,
			git: { pr: 5, head: "abcdef1" },
			metadata,
		});
	});

	it("keeps legacy-named keys whose values could not be read", () => {
		const metadata = {
			pr: "PR-12",
			branch: "my feature branch",
			pr_url: "https://gitlab.example/x/y/-/merge_requests/3",
		};
		expect(applyGitPatch({ metadata }, { pr: 12 })).toEqual({
			ok: true,
			git: { pr: 12 },
			metadata,
		});
	});

	it.each([
		[
			"a pr_url naming another pull request stays",
			{ metadata: { pr: "209", pr_url: OTHER_PR_URL, owner: "ann" } },
			{ pr: 209, head: "abcdef1" },
			{ pr_url: OTHER_PR_URL, owner: "ann" },
		],
		[
			"a pr_url that matches pr goes",
			{ metadata: { pr: "209", pr_url: PR_URL, owner: "ann" } },
			{ repo: REPO, pr: 209, head: "abcdef1" },
			{ owner: "ann" },
		],
		[
			"a pr_url that gave the number goes, the unreadable pr stays",
			{ metadata: { pr: "abc", pr_url: PR_URL, owner: "ann" } },
			{ repo: REPO, pr: 209, head: "abcdef1" },
			{ pr: "abc", owner: "ann" },
		],
		[
			"an unreadable branch stays",
			{ metadata: { pr: "209", pr_url: OTHER_PR_URL, branch: "two words" } },
			{ pr: 209, head: "abcdef1" },
			{ pr_url: OTHER_PR_URL, branch: "two words" },
		],
		[
			"nothing goes when the node already has git",
			{
				git: { pr: 5 },
				metadata: { pr: "209", pr_url: OTHER_PR_URL, owner: "ann" },
			},
			{ pr: 5, head: "abcdef1" },
			{ pr: "209", pr_url: OTHER_PR_URL, owner: "ann" },
		],
	])("%s", (_name, node, git, metadata) => {
		expect(applyGitPatch(node, { head: "abcdef1" })).toEqual({
			ok: true,
			git,
			metadata,
		});
	});

	it("does not modify the node it reads", () => {
		const node = { metadata: { pr: 1, other: 2 } };
		applyGitPatch(node, { head: "abcdef1" });
		applyGitPatch(node, null);
		expect(node).toEqual({ metadata: { pr: 1, other: 2 } });
	});

	it("unlinking a legacy link drops only the readable keys", () => {
		const metadata = { branch: "feat/x", head: "Alice", owner: "ann" };
		expect(applyGitPatch({ metadata }, null)).toEqual({
			ok: true,
			git: undefined,
			metadata: { head: "Alice", owner: "ann" },
		});
	});
});

describe("pullRequestPatch — the Pull request field's text", () => {
	it.each<[string, string, unknown]>([
		["a full link", PR_URL, { repo: REPO, pr: 209 }],
		["a link with /files", `${PR_URL}/files`, { repo: REPO, pr: 209 }],
		["a link with a query", `${PR_URL}?x`, { repo: REPO, pr: 209 }],
		["a link with a fragment", `${PR_URL}#y`, { repo: REPO, pr: 209 }],
		[
			"an http link",
			"http://github.com/acme/app/pull/7",
			{ repo: "acme/app", pr: 7 },
		],
		[
			"a www link",
			"https://www.github.com/acme/app/pull/7",
			{ repo: "acme/app", pr: 7 },
		],
		["a number", "60", { pr: 60 }],
		["a number with #", "#60", { pr: 60 }],
		["surrounding spaces", "  60 ", { pr: 60 }],
		["empty (clears both)", "  ", { repo: null, pr: null }],
		["another host", "https://gitlab.com/acme/app/pull/7", null],
		["plain text", "my change", null],
		["zero", "0", null],
	])("%s", (_name, text, patch) => {
		expect(pullRequestPatch(text)).toEqual(patch);
	});
});

describe("pullRequestUrl", () => {
	it("is built from the repository and the number", () => {
		expect(pullRequestUrl({ repo: "acme/app", pr: 209 })).toBe(
			"https://github.com/acme/app/pull/209",
		);
	});

	it.each<[string, GitLink | undefined]>([
		["no repository", { pr: 209, branch: "feat/x" }],
		["no number", { repo: "acme/app", branch: "feat/x" }],
		["no link", undefined],
	])("is null with %s", (_name, link) => {
		expect(pullRequestUrl(link)).toBeNull();
	});
});
