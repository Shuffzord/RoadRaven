// The pull request condition of a node check, answered by the `gh` command.
import type { CheckTarget } from "../../../../../shared/checks";
import { capture, isAncestor, originRepo } from "./git";

interface PullRequest {
	state: string;
	headRefOid: string;
	mergeCommit: { oid: string } | null;
	/** Check runs carry status + conclusion, commit statuses carry state. */
	statusCheckRollup: { conclusion?: string; state?: string }[];
}

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

async function readPullRequest(
	cwd: string,
	repo: string,
	pr: number,
): Promise<PullRequest | null> {
	const fields = "state,headRefOid,mergeCommit,statusCheckRollup";
	const args = ["pr", "view", String(pr), "--repo", repo, "--json", fields];
	const { code, out } = await capture("gh", args, cwd);
	if (code !== 0) return null;
	try {
		return JSON.parse(out) as PullRequest;
	} catch {
		return null;
	}
}

/** Merged after the node was started, and the merge is in the current commit. */
async function mergedHere(
	cwd: string,
	pr: PullRequest,
	base: string,
	head: string,
): Promise<boolean> {
	const merge = pr.mergeCommit?.oid;
	if (pr.state !== "MERGED" || !merge) return false;
	if (await isAncestor(cwd, merge, base)) return false;
	return isAncestor(cwd, merge, head);
}

function checksPassed(pr: PullRequest, head: string): boolean {
	const checks = pr.statusCheckRollup ?? [];
	return (
		pr.headRefOid === head &&
		checks.length > 0 &&
		checks.every((c) => PASSED.has(c.conclusion || c.state || ""))
	);
}

/** Why the pull request condition does not hold, or null when it does. */
export async function pullRequestProblem(
	cwd: string,
	target: CheckTarget,
	base: string,
	head: string,
): Promise<string | null> {
	const { pr: number, repo } = target;
	if (!number) return "the node has no pull request linked";
	const origin = await originRepo(cwd);
	if (!origin) return "the project's origin is not a GitHub repository";
	if (repo && repo.toLowerCase() !== origin)
		return `the pull request is in ${repo}, this project is ${origin}`;
	const pr = await readPullRequest(cwd, origin, number);
	if (!pr) return `gh could not read pull request #${number}`;
	if (target.check.pr === "merged")
		return (await mergedHere(cwd, pr, base, head))
			? null
			: `pull request #${number} is not merged into this commit since the node was started`;
	return checksPassed(pr, head)
		? null
		: `pull request #${number} has no passing checks for this commit`;
}
