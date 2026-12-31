// The one gate every move to a done status goes through (docs/node-proof.md,
// rule 8): the user's own edits and the raw event path here, the agent tools
// in rpc/agentProofGate.ts.
import {
	checkOf,
	checksGuarding,
	guardsIn,
	type NodeCheck,
} from "../../../../../packages/core/src/check";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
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

export const categoryIn = (status: string) =>
	categoryOf(useRoadmapStore.getState().schema ?? {}, status);

/** The checks a move to `status` needs; empty when it needs none. */
export function checksForMove(nodeId: string, status: string): string[] {
	const { schema, nodeIndex } = useRoadmapStore.getState();
	if (!schema || nodeIndex.get(nodeId)?.status === status) return [];
	return categoryIn(status) === "done"
		? checksGuarding(schema.nodes, nodeId)
		: [];
}

/** How often to look again when the roadmap changes under a judgement. */
const LOOKS = 5;

/**
 * What `judge` says of the roadmap as it is when it answers, and which revision
 * that is. It waits for the main process, and meanwhile another write, or
 * another file, could make its answer one about a roadmap that is gone. Null
 * when that keeps happening.
 */
export async function judgeCurrent<T>(
	judge: () => Promise<T>,
): Promise<{ verdict: T; revision: number } | null> {
	for (let look = 0; look < LOOKS; look++) {
		const revision = useRoadmapStore.getState().agentRevision;
		const verdict = await judge();
		if (isStillAt(revision)) return { verdict, revision };
	}
	return null;
}

/** Asked again right before the write: nothing may come in between. */
export const isStillAt = (revision: number) =>
	useRoadmapStore.getState().agentRevision === revision;

let tail: Promise<unknown> = Promise.resolve();

/**
 * One gated write at a time, from the judgement to the end of the write: two
 * at once could each be judged on a roadmap without the other.
 */
export function inTurn<T>(write: () => Promise<T>): Promise<T> {
	const result = tail.then(write);
	tail = result.catch(() => undefined);
	return result;
}

/** The node above whose check guards this one, as a set. */
export function guardAbove(nodeId: string): Set<string> {
	const { schema } = useRoadmapStore.getState();
	const guard = guardsIn(schema?.nodes ?? []).get(nodeId);
	return new Set(guard && guard !== nodeId ? [guard] : []);
}

/**
 * Those of `checkIds` that have not passed for the current commit. `above`:
 * the ones that guard a node from above, see requestFor.
 */
export async function unprovenOf(
	checkIds: string[],
	above: ReadonlySet<string>,
	changes: NodeChange[] = [],
): Promise<CheckState[]> {
	if (checkIds.length === 0) return [];
	const states = await checkStates(checkIds, changes, above);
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

/**
 * A write with a revision of its own: in browser mode every tab has to get it,
 * or a tab's older copy of the check would win over what the app notes next.
 */
export function writeCheck(nodeId: string, check: NodeCheck): void {
	useRoadmapStore.getState().updateNodesBatch([{ nodeId, check }]);
}

async function lockCheck(holder: RoadmapNode | undefined) {
	const check = checkOf(holder);
	if (!holder || !check) return;
	const { base } = await startedCheck(check, holder.git?.branch);
	const now = checkNow(holder.id);
	// Another window may have noted the start meanwhile.
	if (now && !now.base) noteBase(holder.id, now, base);
}

const checkNow = (id: string) =>
	checkOf(useRoadmapStore.getState().nodeIndex.get(id));

function noteBase(id: string, check: NodeCheck, base: string | undefined) {
	if (base) writeCheck(id, { ...check, locked: true, base });
	else if (!check.locked) writeCheck(id, { ...check, locked: true });
}

/**
 * Lock the check that guards a node, its own or the one above, when work on
 * the node has started, and note the commit.
 */
export async function noteStart(nodeId: string): Promise<void> {
	const { schema, nodeIndex } = useRoadmapStore.getState();
	const node = nodeIndex.get(nodeId);
	if (!node || categoryIn(node.status ?? "") === "open") return;
	const guard = guardsIn(schema?.nodes ?? []).get(nodeId);
	if (guard) await lockCheck(nodeIndex.get(guard));
}

/** Whether work on a node with this status goes on: neither open nor done. */
export const isUnderWay = (status = "") =>
	!["open", "done"].includes(categoryIn(status) ?? "open");

/** Work can start before the roadmap is saved, when no commit is known yet. */
export async function noteLateStarts(): Promise<void> {
	const { filePath, schema, nodeIndex } = useRoadmapStore.getState();
	if (!filePath) return;
	const holders = new Set(
		[...guardsIn(schema?.nodes ?? [])].flatMap(([id, guard]) =>
			guard && isUnderWay(nodeIndex.get(id)?.status) ? guard : [],
		),
	);
	for (const id of holders)
		if (!checkNow(id)?.base) await lockCheck(nodeIndex.get(id));
}

/** Set a status the user chose; an unproven done asks them first. */
export async function changeStatus(
	nodeId: string,
	status: string,
): Promise<void> {
	const starts = startsWork(nodeId, status);
	const checkIds = checksForMove(nodeId, status);
	const blockers =
		checkIds.length > 0 ? await unprovenOf(checkIds, guardAbove(nodeId)) : [];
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
	const { applyEventBatch } = useRoadmapStore.getState();
	const guarded = updates.map((u) => checksForMove(u.nodeId, u.status));
	const free = updates.filter((_, i) => guarded[i].length === 0);
	const started = free.filter((u) => startsWork(u.nodeId, u.status));
	applyEventBatch(free);
	for (const { nodeId } of started) await noteStart(nodeId);
	const claims = updates.filter((_, i) => guarded[i].length > 0);
	if (claims.length > 0) await inTurn(() => applyClaims(claims, replayed));
}

async function applyClaims(
	updates: EventUpdates,
	replayed: boolean,
): Promise<void> {
	const { applyEventBatch, nodeIndex, filePath } = useRoadmapStore.getState();
	for (const update of updates) {
		const judged = await judgeCurrent(() =>
			unprovenOf(
				checksForMove(update.nodeId, update.status),
				guardAbove(update.nodeId),
			),
		);
		// Another roadmap was opened meanwhile: the event was not about it.
		if (useRoadmapStore.getState().filePath !== filePath) return;
		const proven = judged?.verdict.length === 0;
		if (proven && isStillAt(judged.revision)) applyEventBatch([update]);
		else if (!replayed)
			useToastStore.getState().pushToast({
				type: "file_error",
				source: "proof",
				detail: `Refused: ${update.source ?? "an event"} set "${nodeIndex.get(update.nodeId)?.title}" done, but its check has not passed.`,
			});
	}
}
