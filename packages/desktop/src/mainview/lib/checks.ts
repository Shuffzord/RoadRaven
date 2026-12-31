// The renderer's side of node checks: describes the open roadmap's checks to
// the main process, which runs and judges them (docs/node-proof.md).
import {
	type NodeCheck,
	uncheckedDone,
} from "../../../../../packages/core/src/check";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import { isDone } from "../../../../../packages/core/src/statusCategory";
import type {
	CheckRequest,
	CheckRpc,
	CheckState,
} from "../../../../../shared/checks";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";

/** Ask the main process; null outside the app or when it does not answer. */
async function ask<K extends keyof CheckRpc>(
	method: K,
	params: CheckRpc[K]["params"],
): Promise<CheckRpc[K]["response"] | null> {
	try {
		const { electroview } = await import("../rpc");
		const request = electroview?.rpc?.request as unknown as
			| {
					[M in K]: (
						p: CheckRpc[M]["params"],
					) => Promise<CheckRpc[M]["response"]>;
			  }
			| undefined;
		return (await request?.[method](params)) ?? null;
	} catch {
		return null;
	}
}

/** What a write is about to change on a node, before it is applied. */
export type NodeChange = Pick<RoadmapNode, "id"> &
	Partial<Pick<RoadmapNode, "check" | "git">>;

/** The request for these nodes' checks, with `changes` as if applied. */
function requestFor(nodeIds: string[], changes: NodeChange[]): CheckRequest {
	const { nodeIndex, schema, filePath } = useRoadmapStore.getState();
	const targets = nodeIds.flatMap((nodeId) => {
		const node = nodeIndex.get(nodeId);
		if (!node) return [];
		const after = Object.assign(
			{ ...node },
			...changes.filter((c) => c.id === nodeId),
		) as RoadmapNode;
		if (!after.check) return [];
		const { branch, repo, pr } = readGitLink(after) ?? {};
		const done = isDone(schema ?? {}, node.status);
		return [{ nodeId, check: after.check, branch, repo, pr, done }];
	});
	return { filePath, targets };
}

/** Where these nodes' checks stand; without the main process, nowhere. */
export async function checkStates(
	nodeIds: string[],
	changes: NodeChange[] = [],
): Promise<CheckState[]> {
	const request = requestFor(nodeIds, changes);
	const states = await ask("getCheckStates", request);
	return (
		states ??
		request.targets.map(({ nodeId }) => ({
			nodeId,
			state: "unavailable",
			reason: "checks run in the RoadRaven app only",
		}))
	);
}

export async function runChecks(
	nodeIds: string[],
	waitMs: number,
	again = false,
): Promise<CheckState[]> {
	const params = { ...requestFor(nodeIds, []), waitMs, again };
	return (await ask("runChecks", params)) ?? checkStates(nodeIds);
}

export async function approveChecks(nodeIds: string[]): Promise<void> {
	await ask("approveChecks", requestFor(nodeIds, []));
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
	if (check.locked) return check;
	const { filePath } = useRoadmapStore.getState();
	const answer = await ask("currentCommit", { filePath, branch });
	const base = check.base ?? answer?.commit ?? undefined;
	return base ? { ...check, locked: true, base } : { ...check, locked: true };
}

/** Ids of the open roadmap's nodes that have a check of their own. */
export function checkedNodeIds(): string[] {
	const { nodeIndex } = useRoadmapStore.getState();
	return [...nodeIndex.values()].filter((n) => n.check).map((n) => n.id);
}

/** Bring proofStore up to date; answers the states. */
export async function refreshProof(): Promise<CheckState[]> {
	const nodeIds = checkedNodeIds();
	const known = Object.keys(useProofStore.getState().states).length;
	if (nodeIds.length === 0 && known === 0) return [];
	const states = nodeIds.length > 0 ? await checkStates(nodeIds) : [];
	const { schema, nodeIndex } = useRoadmapStore.getState();
	const unchecked = uncheckedDone(schema?.nodes ?? [], ({ id }) =>
		isDone(schema ?? {}, nodeIndex.get(id)?.status ?? ""),
	);
	useProofStore.getState().setStates(states, unchecked);
	return states;
}
