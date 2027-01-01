// Decides and runs node checks. The rules are in docs/node-proof.md.
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { NodeCheck } from "../../../../../packages/core/src/check";
import type {
	CheckRequest,
	CheckState,
	CheckTarget,
} from "../../../../../shared/checks";
import {
	allow,
	allowedCommands,
	type Proof,
	pickedFolder,
	proofsOf,
	saveProof,
} from "./checkStore";
import {
	allowReading,
	branchRef,
	changedFiles,
	findRepository,
	hasAll,
	isAncestor,
	type Repository,
	type Snapshot,
	sameContent,
	snapshot,
	type Worktree,
} from "./git";
import { pullRequestProblem } from "./pullRequest";
import { allowChecksToRun, type CommandResult, runCommand } from "./runCommand";

const DEFAULT_TIMEOUT_SEC = 600;
const SHOWN_FILES = 5;
/** Each check costs git a few processes, and any local program can ask. */
const MOST_AT_ONCE = 100;

const UNSAVED = "save the roadmap first";

/** The files the open roadmap itself is made of, absolute. */
export type OwnFiles = () => string[];

interface Place {
	repo: Repository;
	/** The roadmap's own files, relative to a worktree. */
	ignored: string[];
	/** The roadmap file, as its nodes' proofs are filed under. */
	roadmap: string;
}

/** Where a node's proof is kept: two roadmaps can use one node id. */
const slotOf = ({ roadmap }: Place, nodeId: string) => `${roadmap}#${nodeId}`;

/** A node with a check anywhere: its repository and slot. */
const keyOf = (place: Place, nodeId: string) =>
	`${place.repo.id}\0${slotOf(place, nodeId)}`;

/** What a command approval covers: the exact folder and argv. */
const commandKey = (check: NodeCheck) =>
	JSON.stringify([check.cwd ?? "", ...(check.run ?? [])]);

/** Identity of a check: a proof for another one, or another PR, is not its. */
function checkKey({ check, repo, pr: number }: CheckTarget): string {
	const { run, cwd, files, landedOn, pr } = check;
	return JSON.stringify([
		run,
		cwd,
		files?.changed,
		files?.unchanged,
		landedOn,
		pr && [pr, repo, number],
	]);
}

function listed(files: string[]): string {
	const rest = files.length - SHOWN_FILES;
	const names = files.slice(0, SHOWN_FILES).join(", ");
	return rest > 0 ? `${names} and ${rest} more` : names;
}

async function locate(
	filePath: string | null,
	ownFiles: OwnFiles,
): Promise<Place | string> {
	if (!filePath) return UNSAVED;
	const folder = pickedFolder(filePath) ?? dirname(filePath);
	const repo = await findRepository(folder);
	if (!repo) return `${folder} is not in a git repository with a commit`;
	const root = repo.home.path;
	const inProject = (path: string) => {
		try {
			const folder = realpathSync.native(dirname(path));
			const inside = relative(root, join(folder, basenameOf(path)));
			// Another Windows drive has no relative path.
			return isAbsolute(inside) ? ".." : inside.split(sep).join("/");
		} catch {
			return "..";
		}
	};
	const ignored = [filePath, ...ownFiles()]
		.map(inProject)
		.filter((path) => !path.startsWith(".."));
	const own = inProject(filePath);
	const roadmap = own.startsWith("..") ? filePath : own;
	return { repo, ignored, roadmap };
}

const basenameOf = (path: string) => path.slice(dirname(path).length + 1);

/** The worktree the node's work is in, or why there is none. */
async function treeOf(
	{ repo }: Place,
	{ branch }: CheckTarget,
): Promise<Worktree | string> {
	if (!branch) return repo.home;
	const tree = repo.worktrees.find((t) => t.branch === branch);
	if (tree) return tree;
	const { path, head } = repo.home;
	// Gone everywhere: it was merged and deleted, which is how most end.
	const ref = await branchRef(path, branch, [
		"refs/heads/",
		"refs/remotes/origin/",
	]);
	const elsewhere = ref && !(await isAncestor(path, ref, head));
	return elsewhere
		? `branch ${branch} is not merged and not checked out in any worktree`
		: repo.home;
}

function isAllowed(project: string, check: NodeCheck): boolean {
	const commands = allowedCommands(project);
	if (!commands) return false;
	return !check.run || commands.includes(commandKey(check));
}

const describe = (nodeId: string, proof: Proof): Omit<CheckState, "state"> => ({
	nodeId,
	reason: proof.reason,
	changedFiles: proof.changedFiles,
	changedSince: proof.changedSince,
	commit: proof.commit,
	at: proof.at,
	exitCode: proof.exitCode,
	output: proof.output,
	tries: proof.tries,
});

/** What a stored proof says about the commit the worktree is at now. */
async function judge(
	target: CheckTarget,
	proof: Proof | undefined,
	tree: Worktree,
	ignored: string[],
): Promise<CheckState> {
	const state =
		proof && !proof.accepted
			? await verdict(target, proof, tree, ignored)
			: undefined;
	return proof && state
		? { ...describe(target.nodeId, proof), state }
		: { nodeId: target.nodeId, state: "not-run" };
}

/** What a result says now; undefined for a failure the project moved past. */
async function verdict(
	{ done, check }: CheckTarget,
	{ ok, commit, settled, heldAt }: Proof,
	{ path, head }: Worktree,
	ignored: string[],
): Promise<"passed" | "stale" | "failed" | undefined> {
	// Work goes on under this check again, so all of it has to hold again.
	if (settled && !done) return "stale";
	const same = await sameContent(path, commit, head, ignored);
	if (!ok) return same ? "failed" : undefined;
	const holds = same || (done && !check.run && (await lasts()));
	return holds ? "passed" : "stale";

	// What files changed or where a commit landed stays true for finished work;
	// what a command answers does not, nor that its protected files are intact.
	async function lasts() {
		if (!(await isAncestor(path, commit, head))) return false;
		return !(await provenFilesProblem(path, check, heldAt, head));
	}
}

/** The stored proof of this node for this very check. */
function proofFor(place: Place, target: CheckTarget): Proof | undefined {
	const proofs = proofsOf(place.repo.id);
	const slot = slotOf(place, target.nodeId);
	const proof = Object.hasOwn(proofs, slot) ? proofs[slot] : undefined;
	return proof?.check === checkKey(target) ? proof : undefined;
}

/**
 * The commit at which finished work held in full. Later changes to files are
 * other nodes' work, so from then on only its command has to pass again, and
 * the protected files it was proven with have to stay.
 */
async function settledAt(
	cwd: string,
	target: CheckTarget,
	known: Proof | undefined,
	head: string,
): Promise<string | undefined> {
	const heldAt = target.done ? known?.heldAt : undefined;
	return heldAt && (await isAncestor(cwd, heldAt, head)) ? heldAt : undefined;
}

/** Counts the runs at one commit until one passes. */
function triesAt(head: string, known: Proof | undefined): number | undefined {
	if (known?.output === undefined || known.ok || known.commit !== head)
		return undefined;
	return (known.tries ?? 1) + 1;
}

const uncommitted = (cwd: string, dirty: string[]) =>
	`uncommitted changes in ${cwd}: ${listed(dirty)}. A proof belongs to a commit: commit them, or give the work its own branch and worktree and set the node's git.branch`;

/** Why a pass at this commit is no proof of the files as they are now. */
async function treeDoubt(
	cwd: string,
	{ ignored }: Place,
): Promise<Pick<CheckState, "state" | "reason"> | undefined> {
	const now = await snapshot(cwd, ignored);
	if (!now)
		return { state: "unavailable", reason: "git could not read the project" };
	return now.dirty.length > 0
		? { state: "stale", reason: uncommitted(cwd, now.dirty) }
		: undefined;
}

/** Why a result belongs to no commit: something moved while the check ran. */
function whatMoved(before: Snapshot, after: Snapshot | null): string | null {
	if (!after) return "git could not read the project";
	if (after.head !== before.head)
		return "a commit was made while the check ran, so its result belongs to neither";
	return after.dirty.length > 0
		? `files changed while the check ran, so its result counts for no commit: ${listed(after.dirty)}`
		: null;
}

/** Results within one request, by worktree, commit and command. */
type Results = Map<string, Promise<CommandResult>>;

export class CheckEngine {
	/** The checks waiting or running, by `<project>\0<nodeId>`. */
	private readonly active = new Map<string, Promise<void>>();
	/** Checks that ended while nobody waited: the next request gets their answer. */
	private readonly unread = new Set<string>();
	/** The last thing that kept a check from giving a result, by the same key. */
	private readonly obstacles = new Map<string, string>();
	/** One check at a time per worktree. */
	private readonly queues = new Map<string, Promise<unknown>>();

	constructor(private readonly ownFiles: OwnFiles) {
		allowChecksToRun();
		allowReading();
	}

	async states(request: CheckRequest): Promise<CheckState[]> {
		const { filePath, targets, forCard } = request;
		const place = await locate(filePath, this.ownFiles);
		const states = await Promise.all(
			targets.map((target) => this.state(place, target)),
		);
		if (forCard || typeof place === "string") return states;
		const doubts = new Map<string, ReturnType<typeof treeDoubt>>();
		return Promise.all(
			states.map(async (state, i) => {
				if (state.state !== "passed") return state;
				const tree = await treeOf(place, targets[i]);
				if (typeof tree === "string") return state;
				const doubt = doubts.get(tree.path) ?? treeDoubt(tree.path, place);
				doubts.set(tree.path, doubt);
				return { ...state, ...(await doubt) };
			}),
		);
	}

	private async state(
		place: Place | string,
		target: CheckTarget,
	): Promise<CheckState> {
		const { nodeId } = target;
		if (typeof place === "string")
			return {
				nodeId,
				state: "unavailable",
				reason: place,
				needsFolder: place !== UNSAVED,
			};
		const project = place.repo.id;
		if (this.active.has(keyOf(place, nodeId)))
			return { nodeId, state: "running" };
		const proof = proofFor(place, target);
		// Your word is for the node as you left it: reopened, it needs a check.
		if (proof?.accepted && target.done)
			return { ...describe(nodeId, proof), state: "accepted" };
		// Before the approval no git command that reads the project's files runs.
		if (!allowedCommands(project)) return { nodeId, state: "needs-approval" };
		return this.judged(place, target, proof);
	}

	private async judged(
		place: Place,
		target: CheckTarget,
		proof: Proof | undefined,
	): Promise<CheckState> {
		const { nodeId } = target;
		const project = place.repo.id;
		const tree = await treeOf(place, target);
		if (typeof tree === "string")
			return { nodeId, state: "unavailable", reason: tree };
		const judged = await judge(target, proof, tree, place.ignored);
		if (judged.state === "passed") return judged;
		if (!isAllowed(project, target.check))
			return { ...judged, state: "needs-approval" };
		return judged.state === "not-run"
			? { ...judged, reason: this.obstacles.get(keyOf(place, nodeId)) }
			: judged;
	}

	/**
	 * Runs what needs running and answers when all ended or after `waitMs`. A
	 * check whose command failed at this commit runs again only when `again` is set.
	 */
	async run(
		request: CheckRequest,
		waitMs: number,
		again = false,
	): Promise<CheckState[]> {
		const place = await locate(request.filePath, this.ownFiles);
		if (typeof place === "string") return this.states(request);
		if (request.targets.length > MOST_AT_ONCE)
			return request.targets.map(({ nodeId }) => ({
				nodeId,
				state: "unavailable",
				reason: `more than ${MOST_AT_ONCE} checks at once: run them a phase at a time`,
			}));
		const states = await this.states(request);
		const results: Results = new Map();
		for (const [i, target] of request.targets.entries()) {
			const key = keyOf(place, target.nodeId);
			if (this.isDue(key, states[i], again))
				this.active.set(key, this.runOne(key, place, target, results));
		}
		const jobs = request.targets.map((target) =>
			this.active.get(keyOf(place, target.nodeId)),
		);
		await Promise.race([
			Promise.all(jobs),
			new Promise((done) => setTimeout(done, waitMs)),
		]);
		for (const target of request.targets)
			this.unread.delete(keyOf(place, target.nodeId));
		return this.states(request);
	}

	private isDue(
		key: string,
		{ state, output }: CheckState,
		again: boolean,
	): boolean {
		if (this.active.has(key)) return false;
		// Without a command's output it was a fact, such as a commit that has not
		// landed. That can change at the same commit, and costs little to ask.
		if (state === "failed") return again || output === undefined;
		return /^(stale|not-run)$/.test(state) && (again || !this.unread.has(key));
	}

	private async runOne(
		key: string,
		place: Place,
		target: CheckTarget,
		results: Results,
	): Promise<void> {
		this.obstacles.delete(key);
		try {
			const tree = await treeOf(place, target);
			if (typeof tree === "string") return;
			const previous = this.queues.get(tree.path) ?? Promise.resolve();
			const turn = previous.then(() =>
				this.prove(place, target, tree.path, results),
			);
			this.queues.set(
				tree.path,
				turn.catch(() => undefined),
			);
			const obstacle = await turn;
			if (obstacle) this.obstacles.set(key, obstacle);
		} catch (err) {
			this.obstacles.set(key, `the check could not be run: ${String(err)}`);
		} finally {
			this.active.delete(key);
			this.unread.add(key);
		}
	}

	/** One check from a clean commit to a stored proof, or what prevented it. */
	private async prove(
		place: Place,
		target: CheckTarget,
		cwd: string,
		results: Results,
	): Promise<string | null> {
		const { repo, ignored } = place;
		// The approval may have been given for another request in the queue.
		if (!isAllowed(repo.id, target.check)) return "the command is not allowed";
		const before = await snapshot(cwd, ignored);
		if (!before) return "git could not read the project";
		if (before.dirty.length > 0) return uncommitted(cwd, before.dirty);
		const known = proofFor(place, target);
		const settled = await settledAt(cwd, target, known, before.head);
		const outcome = await this.outcome(
			cwd,
			target,
			before.head,
			settled,
			results,
		);
		const moved = whatMoved(before, await snapshot(cwd, ignored));
		if (moved) return moved;
		saveProof(repo.id, slotOf(place, target.nodeId), {
			check: checkKey(target),
			commit: before.head,
			at: new Date().toISOString(),
			tries: triesAt(before.head, known),
			settled: settled !== undefined,
			heldAt: settled ?? (outcome.ok ? before.head : undefined),
			...outcome,
		});
		return null;
	}

	/** Whether the check holds at `head`; for finished work see settledAt. */
	private async outcome(
		cwd: string,
		target: CheckTarget,
		head: string,
		settled: string | undefined,
		results: Results,
	): Promise<Omit<Proof, "check" | "commit" | "at">> {
		const problem = settled
			? await provenFilesProblem(cwd, target.check, settled, head)
			: await factProblem(cwd, target, head);
		if (typeof problem === "string") return { ok: false, reason: problem };
		if (problem) return { ok: false, ...problem };
		if (!target.check.run) return { ok: true };
		const result = await this.command(cwd, target.check, head, results);
		const failure = commandProblem(target.check, result);
		return {
			ok: failure === null,
			reason: failure ?? undefined,
			exitCode: result.exitCode ?? undefined,
			output: result.output,
		};
	}

	private command(
		cwd: string,
		check: NodeCheck,
		head: string,
		results: Results,
	): Promise<CommandResult> {
		const key = [cwd, head, commandKey(check)].join("\0");
		const known = results.get(key);
		if (known) return known;
		const result = runIn(cwd, check);
		results.set(key, result);
		return result;
	}

	/** What an approval would allow: the project and these exact commands. */
	async pending({ filePath, targets }: CheckRequest): Promise<{
		project: string;
		folder: string;
		checks: NodeCheck[];
	} | null> {
		const place = await locate(filePath, this.ownFiles);
		if (typeof place === "string") return null;
		const project = place.repo.id;
		const checks = new Map(
			targets
				.filter((target) => !isAllowed(project, target.check))
				.map((target) => [commandKey(target.check), target.check]),
		);
		return {
			project,
			folder: place.repo.home.path,
			checks: [...checks.values()],
		};
	}

	allow(project: string, checks: NodeCheck[]): void {
		allow(project, checks.filter((c) => c.run).map(commandKey));
	}

	/** The user marked these nodes done without a passing check. */
	async accept({ filePath, targets }: CheckRequest): Promise<boolean> {
		const place = await locate(filePath, this.ownFiles);
		if (typeof place === "string") return false;
		for (const target of targets) {
			saveProof(place.repo.id, slotOf(place, target.nodeId), {
				check: checkKey(target),
				ok: false,
				accepted: true,
				commit: place.repo.home.head,
				at: new Date().toISOString(),
			});
		}
		return true;
	}

	/** The commit of the worktree a node on `branch` belongs to. */
	async currentCommit(filePath: string | null, branch?: string) {
		const place = await locate(filePath, this.ownFiles);
		if (typeof place === "string") return null;
		const tree = place.repo.worktrees.find((t) => t.branch === branch);
		return (tree ?? place.repo.home).head;
	}
}

/** Run the command in its folder, which must stay inside the worktree. */
async function runIn(root: string, check: NodeCheck): Promise<CommandResult> {
	const failed = (output: string) => ({
		exitCode: null,
		timedOut: false,
		output,
	});
	let folder: string;
	try {
		folder = realpathSync.native(resolve(root, check.cwd ?? "."));
	} catch {
		return failed(`there is no folder ${check.cwd}`);
	}
	if (folder !== root && !folder.startsWith(root + sep))
		return failed(`${check.cwd} leads out of the project`);
	const seconds = check.timeoutSec ?? DEFAULT_TIMEOUT_SEC;
	return runCommand(check.run ?? [], folder, seconds * 1000);
}

function commandProblem(
	check: NodeCheck,
	result: CommandResult | undefined,
): string | null {
	if (!result || result.exitCode === 0) return null;
	if (result.timedOut)
		return `the command was stopped after ${check.timeoutSec ?? DEFAULT_TIMEOUT_SEC} s`;
	return result.exitCode === null
		? `the command did not run to its end: ${result.output}`
		: `the command ended with exit code ${result.exitCode}`;
}

/** Protected files changed: whether that was right is not for git to say. */
type Touched = {
	reason: string;
	changedFiles: string[];
	changedSince: string;
};

/** Why a condition other than the command does not hold; null when all do. */
async function factProblem(
	cwd: string,
	target: CheckTarget,
	head: string,
): Promise<string | Touched | null> {
	const { landedOn, base } = target.check;
	if (base && base !== head && (await isAncestor(cwd, head, base)))
		return `this commit is older than ${base.slice(0, 7)}, where work on the node started`;
	const landed = landedOn && (await branchRef(cwd, landedOn));
	if (landedOn && !(landed && (await isAncestor(cwd, head, landed))))
		return `this commit is not on ${landedOn}`;
	return sinceStartProblem(cwd, target, head);
}

/** The conditions that count from the commit the node was started at. */
async function sinceStartProblem(
	cwd: string,
	target: CheckTarget,
	head: string,
): Promise<string | Touched | null> {
	const { files, pr, base } = target.check;
	if (!files && !pr) return null;
	if (!base)
		return "the app has not noted a commit where work on the node started: set it to an active status in a saved roadmap";
	if (!(await isAncestor(cwd, base, head)))
		return `this commit does not build on ${base.slice(0, 7)}, where work on the node started`;
	const problem = await filesProblem(cwd, target.check, base, head);
	if (problem || !pr) return problem;
	return pullRequestProblem(cwd, target, base, head);
}

async function filesProblem(
	cwd: string,
	{ files, corrections }: NodeCheck,
	base: string,
	head: string,
): Promise<string | Touched | null> {
	const missing = await missingChange(cwd, files?.changed, base, head);
	if (missing) return missing;
	const corrected = corrections?.at(-1)?.commit;
	return forbiddenChange(cwd, files?.unchanged, corrected ?? base, head);
}

async function missingChange(
	cwd: string,
	changed: string[] = [],
	base: string,
	head: string,
): Promise<string | null> {
	const since = `since ${base.slice(0, 7)}`;
	for (const pattern of changed) {
		const files = await changedFiles(cwd, base, head, pattern);
		if (!files) return `git could not compare with ${base.slice(0, 7)}`;
		if (files.length === 0)
			return `no file matching ${pattern} changed ${since}`;
	}
	return null;
}

async function forbiddenChange(
	cwd: string,
	unchanged: string[] = [],
	base: string,
	head: string,
): Promise<string | Touched | null> {
	const touched: Touched[] = [];
	for (const pattern of unchanged) {
		// A pattern with a typo would protect nothing and always hold.
		if (!(await hasAll(cwd, pattern)))
			return `${pattern} must not change, but no file in the project matches it, or not all that do are checked out`;
		const files = await changedFiles(cwd, base, head, pattern);
		if (!files) return `git could not compare with ${base.slice(0, 7)}`;
		if (files.length > 0)
			touched.push({
				reason: `${listed(files)} changed since ${base.slice(0, 7)}, but ${pattern} must not`,
				changedFiles: files,
				changedSince: base,
			});
	}
	if (touched.length === 0) return null;
	return {
		reason: touched.map((t) => t.reason).join("; "),
		changedFiles: [...new Set(touched.flatMap((t) => t.changedFiles))],
		changedSince: base,
	};
}

/**
 * Whether later work changed or deleted a protected file that finished work was
 * proven with at `heldAt`. Files that came later are not its own.
 */
async function provenFilesProblem(
	cwd: string,
	check: NodeCheck,
	heldAt: string | undefined,
	head: string,
): Promise<string | Touched | null> {
	if (!heldAt) return null;
	const since = await lastWord(cwd, check, heldAt);
	const changed = new Set<string>();
	for (const pattern of check.files?.unchanged ?? []) {
		const own = await changedFiles(cwd, heldAt, head, pattern, true);
		const lately = await changedFiles(cwd, since, head, pattern);
		if (!own || !lately)
			return `git could not compare with ${since.slice(0, 7)}`;
		for (const file of own.filter((f) => lately.includes(f))) changed.add(file);
	}
	if (changed.size === 0) return null;
	return {
		reason: `${listed([...changed])} changed since ${since.slice(0, 7)}, and this node was proven with it`,
		changedFiles: [...changed],
		changedSince: since,
	};
}

/** The commit from which protected files count: a correction after `heldAt`. */
async function lastWord(
	cwd: string,
	{ corrections }: NodeCheck,
	heldAt: string,
) {
	const corrected = corrections?.at(-1)?.commit;
	const isLater = corrected && (await isAncestor(cwd, heldAt, corrected));
	return isLater ? corrected : heldAt;
}
