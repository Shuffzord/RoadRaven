// The one gate every move to a done status goes through (docs/node-proof.md,
// rule 8): the user's own edits and the raw event path here, the agent tools
// in rpc/agentProofGate.ts.
import { checksGuarding } from "../../../../../packages/core/src/check";
import { categoryOf } from "../../../../../packages/core/src/statusCategory";
import type { CheckState } from "../../../../../shared/checks";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";
import { useToastStore } from "../store/toastStore";
import { checkStates, type NodeChange, startedCheck } from "./checks";

type EventUpdates = Parameters<
	ReturnType<typeof useRoadmapStore.getState>["applyEventBatch"]
>[0];

const PROVEN = new Set(["passed", "accepted"]);

const categoryIn = (status: string) =>
	categoryOf(useRoadmapStore.getState().schema ?? {}, status);

/** The checks a move to `status` needs; empty when it needs none. */
export function checksForMove(
	nodeId: string,
	status: string,
	changes: NodeChange[] = [],
): string[] {
	const { schema, nodeIndex } = useRoadmapStore.getState();
	if (!schema || nodeIndex.get(nodeId)?.status === status) return [];
	if (categoryIn(status) !== "done") return [];
	const added = new Set(changes.filter((c) => c.check).map((c) => c.id));
	return checksGuarding(
		schema.nodes,
		nodeId,
		(n) => n.check !== undefined || added.has(n.id),
	);
}

/** Those of `checkIds` that have not passed for the current commit. */
export async function unprovenOf(
	checkIds: string[],
	changes: NodeChange[] = [],
): Promise<CheckState[]> {
	if (checkIds.length === 0) return [];
	const states = await checkStates(checkIds, changes);
	return states.filter((s) => !PROVEN.has(s.state));
}

/** Whether a move to `status` starts work on the node. */
export function startsWork(nodeId: string, status: string): boolean {
	const now = useRoadmapStore.getState().nodeIndex.get(nodeId)?.status;
	return (
		now !== undefined &&
		categoryIn(now) === "open" &&
		categoryIn(status) !== "open"
	);
}

/** Note the commit work on the node starts at, for checks that need it. */
export async function noteStart(nodeId: string): Promise<void> {
	const node = useRoadmapStore.getState().nodeIndex.get(nodeId);
	if (!node?.check) return;
	const check = await startedCheck(node.check, node.git?.branch);
	if (check !== node.check)
		useRoadmapStore.getState().updateNodesBatch([{ nodeId, check }]);
}

/** Set a status the user chose; an unproven done asks them first. */
export async function changeStatus(
	nodeId: string,
	status: string,
): Promise<void> {
	const starts = startsWork(nodeId, status);
	const checkIds = checksForMove(nodeId, status);
	const blockers = checkIds.length > 0 ? await unprovenOf(checkIds) : [];
	if (blockers.length > 0) {
		useProofStore.getState().setPending({ nodeId, status, blockers });
		return;
	}
	useRoadmapStore.getState().updateNodeStatus(nodeId, status);
	if (starts) await noteStart(nodeId);
}

/**
 * Apply status events. Those that would make a guarded node done wait for the
 * gate and are dropped when it refuses; `replayed` ones without a toast.
 */
export async function applyStatusEvents(
	updates: EventUpdates,
	replayed = false,
): Promise<void> {
	const { applyEventBatch, nodeIndex } = useRoadmapStore.getState();
	const guarded = updates.map((u) => checksForMove(u.nodeId, u.status));
	const started = updates.filter((u) => startsWork(u.nodeId, u.status));
	applyEventBatch(updates.filter((_, i) => guarded[i].length === 0));
	for (const { nodeId } of started) await noteStart(nodeId);
	for (const [i, update] of updates.entries()) {
		if (guarded[i].length === 0) continue;
		const blockers = await unprovenOf(guarded[i]);
		if (blockers.length === 0) applyEventBatch([update]);
		else if (!replayed)
			useToastStore.getState().pushToast({
				type: "file_error",
				source: "proof",
				detail: `Refused: ${update.source ?? "an event"} set "${nodeIndex.get(update.nodeId)?.title}" done, but its check has not passed.`,
			});
	}
}
