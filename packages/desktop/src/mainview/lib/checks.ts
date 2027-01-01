// The renderer's side of node checks: describes the open roadmap's checks to
// the main process, which runs and judges them (docs/node-proof.md).
import {
	checkOf,
	doneClaims,
	HUMAN_TYPE,
	type NodeCheck,
} from "../../../../../packages/core/src/check";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import { isDone } from "../../../../../packages/core/src/statusCategory";
import type {
	ApprovalQuestion,
	CheckRequest,
	CheckRpc,
	CheckState,
} from "../../../../../shared/checks";
import { type BareDone, useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";

type CheckDesk = {
	[M in keyof CheckRpc]?: (
		params: CheckRpc[M]["params"],
	) => Promise<CheckRpc[M]["response"]>;
};

let standIn: CheckDesk = {};

/** Answers for the demo page, which has no main process to ask. */
export function answerChecksWith(desk: CheckDesk): void {
	standIn = desk;
}

/** Ask the main process; null outside the app or when it does not answer. */
async function ask<K extends keyof CheckRpc>(
	method: K,
	params: CheckRpc[K]["params"],
): Promise<CheckRpc[K]["response"] | null> {
	try {
		const { electroview } = await import("../rpc");
		// The stand-in has a say only where there is no app to ask.
		const request = (electroview ? electroview.rpc?.request : standIn) as
			| CheckDesk
			| undefined;
		return (await request?.[method]?.(params)) ?? null;
	} catch {
		return null;
	}
}

/** What a write is about to change on a node, before it is applied. */
export type NodeChange = Pick<RoadmapNode, "id"> &
	Partial<Pick<RoadmapNode, "check" | "git">>;

/**
 * The request for these nodes' checks, with `changes` as if applied. Those in
 * `reopened` are asked about as if not done: what held when they were finished,
 * or your word for them, does not cover work that is finished under them now.
 */
function requestFor(
	nodeIds: string[],
	changes: NodeChange[],
	reopened: ReadonlySet<string> = new Set(),
): CheckRequest {
	const { nodeIndex, schema, filePath } = useRoadmapStore.getState();
	const targets = nodeIds.flatMap((nodeId) => {
		const node = nodeIndex.get(nodeId);
		if (!node) return [];
		const after = Object.assign(
			{ ...node },
			...changes.filter((c) => c.id === nodeId),
		) as RoadmapNode;
		const check = checkOf(after);
		if (!check) return [];
		const { branch, repo, pr } = readGitLink(after) ?? {};
		const done = isDone(schema ?? {}, node.status) && !reopened.has(nodeId);
		return [{ nodeId, check, branch, repo, pr, done }];
	});
	return { filePath, targets };
}

/** Where these nodes' checks stand; without the main process, nowhere. */
export async function checkStates(
	nodeIds: string[],
	changes: NodeChange[] = [],
	reopened?: ReadonlySet<string>,
	forCard = false,
): Promise<CheckState[]> {
	const request = { ...requestFor(nodeIds, changes, reopened), forCard };
	const states = (await ask("getCheckStates", request)) ?? [];
	const known = new Set(states.map((s) => s.nodeId));
	// Every id gets an answer: one that is left out would count as proven.
	const missing = nodeIds
		.filter((id) => !known.has(id))
		.map((nodeId): CheckState => {
			const asked = request.targets.some((t) => t.nodeId === nodeId);
			const reason = asked
				? "checks run in the RoadRaven app only"
				: "its check was not found: is its id used twice?";
			return { nodeId, state: "unavailable", reason };
		});
	return [...states, ...missing];
}

export async function runChecks(
	nodeIds: string[],
	waitMs: number,
	again = false,
): Promise<CheckState[]> {
	const params = { ...requestFor(nodeIds, []), waitMs, again };
	return (await ask("runChecks", params)) ?? checkStates(nodeIds);
}

function askUser(question: ApprovalQuestion): Promise<boolean> {
	// Never swap the text under a click.
	if (useProofStore.getState().asking) return Promise.resolve(false);
	return new Promise((resolve) => {
		const answer = (yes: boolean) => {
			useProofStore.setState({ asking: null });
			resolve(yes);
		};
		useProofStore.setState({ asking: { question, answer } });
	});
}

/** Ask the user to allow what these nodes' checks run, until the first no. */
export async function approveChecks(nodeIds: string[]): Promise<void> {
	const questions = await ask("askApproval", requestFor(nodeIds, []));
	for (const question of questions ?? []) {
		if (!(await askUser(question))) break;
		await ask("allowChecks", { id: question.id });
	}
	await refreshProof();
}

export async function acceptUnproven(nodeId: string): Promise<void> {
	await ask("acceptUnproven", requestFor([nodeId], []));
}

export async function pickCheckFolder(): Promise<void> {
	const { filePath } = useRoadmapStore.getState();
	if (filePath) await ask("pickCheckFolder", { filePath });
	await refreshProof();
}

/** The check of a node whose work starts: locked, with its commit noted. */
export async function startedCheck(
	check: NodeCheck,
	branch: string | undefined,
): Promise<NodeCheck> {
	const locked = check.locked ? check : { ...check, locked: true as const };
	if (check.base) return locked;
	const { filePath } = useRoadmapStore.getState();
	const answer = await ask("currentCommit", { filePath, branch });
	if (answer?.commit) return { ...check, locked: true, base: answer.commit };
	return locked;
}

/** Ids of the open roadmap's nodes that have a check of their own. */
export function checkedNodeIds(): string[] {
	const { nodeIndex } = useRoadmapStore.getState();
	return [...nodeIndex.values()].filter((n) => checkOf(n)).map((n) => n.id);
}

/** Old proof counts here: the node that holds the check says that it is old. */
const VOUCHES = new Set<string>(["passed", "accepted", "stale"]);

/** A parent is as proven as what is under it, a `uat` node as its person. */
const needsVouching = (node: RoadmapNode) =>
	!node.children?.length && node.type !== HUMAN_TYPE;

/** Done nodes without a check of their own that nothing vouches for. */
function findBareDone(states: CheckState[]): Record<string, BareDone> {
	const { schema, nodeIndex } = useRoadmapStore.getState();
	const doubtful = new Set(
		states.filter((s) => !VOUCHES.has(s.state)).map((s) => s.nodeId),
	);
	const claims = doneClaims(schema?.nodes ?? [], (node) =>
		isDone(schema ?? {}, node.status),
	);
	const lines: Record<string, BareDone> = {};
	for (const [id, checkIds] of claims) {
		const node = nodeIndex.get(id);
		if (!node || checkOf(node)) continue;
		if ([...checkIds].some((checkId) => doubtful.has(checkId)))
			lines[id] = "unproven";
		else if (checkIds.size === 0 && needsVouching(node))
			lines[id] = "unchecked";
	}
	return lines;
}

/** What a result is about: the check, without what starting the work adds. */
function checkNow(nodeId: string): string {
	const node = useRoadmapStore.getState().nodeIndex.get(nodeId);
	const check = { ...(node && checkOf(node)) };
	delete check.locked;
	delete check.base;
	delete check.startedUnder;
	return JSON.stringify(check);
}

/** Bring proofStore up to date; answers the states. */
export async function refreshProof(): Promise<CheckState[]> {
	const { filePath } = useRoadmapStore.getState();
	const nodeIds = checkedNodeIds();
	const known = Object.keys(useProofStore.getState().states).length;
	if (nodeIds.length === 0 && known === 0) return [];
	const asked = new Map(nodeIds.map((id) => [id, checkNow(id)]));
	const answers =
		nodeIds.length > 0 ? await checkStates(nodeIds, [], undefined, true) : [];
	// Another roadmap was opened meanwhile: the answer is not about it.
	if (useRoadmapStore.getState().filePath !== filePath) return [];
	// A check that was replaced meanwhile did not earn the answer.
	const states = answers.filter(
		({ nodeId }) => checkNow(nodeId) === asked.get(nodeId),
	);
	useProofStore.setState({
		states: Object.fromEntries(states.map((s) => [s.nodeId, s])),
		// Without any check in the roadmap, done is what it always was.
		bareDone: nodeIds.length > 0 ? findBareDone(states) : {},
	});
	return states;
}
