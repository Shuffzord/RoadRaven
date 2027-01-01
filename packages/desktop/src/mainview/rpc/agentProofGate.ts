// Agent writes against node checks (docs/node-proof.md). agentRpcHandler asks
// here before it applies a write, and hands over the checkNode tool.
import {
	checkOf,
	checksGuarding,
	doneClaims,
	guardsIn,
	HUMAN_TYPE,
	type NodeCheck,
} from "../../../../../packages/core/src/check";
import {
	applyGitPatch,
	type GitLinkPatch,
} from "../../../../../packages/core/src/gitLink";
import type {
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import { type CheckState, commandText } from "../../../../../shared/checks";
import { isGeneratedView, planViewReason } from "../../planView";
import {
	checkedNodeIds,
	checkStates,
	type NodeChange,
	refreshProof,
	runChecks,
} from "../lib/checks";
import {
	NEW_NODE,
	type PlanNode,
	planAfter,
	planOf,
	type WriteItem,
} from "../lib/planAfter";
import {
	categoryIn,
	guardAbove,
	inTurn,
	judgeCurrent,
	noteLateStarts,
	noteStart,
	setBackBy,
	unprovenOf,
	writeCheck,
} from "../lib/proofGate";
import { useEventLogStore } from "../store/eventLogStore";
import { useRoadmapStore } from "../store/roadmapStore";
import type { AgentResult } from "./agentRpcHandler";

type Refusal = Extract<AgentResult, { ok: false }>;
type ResolveStatus = (input: string) => string | undefined;
type StatusSource = Pick<RoadmapSchema, "statusConfig">;
type ResolveIn = (schema: StatusSource, input: string) => string | undefined;
type Item = WriteItem & { git?: GitLinkPatch | null };

/** Under the MCP server's 30 s request limit. */
const WAIT_MS = 20_000;

/** Files kept with a correction, for the side panel; the commit has them all. */
const MOST_FILES = 20;

const LOCKED_HINT =
	"Work on this node has started, so only the human can change or remove its check, in RoadRaven's side panel. Tell them what is wrong with it.";

const nodeOf = (id: string) => useRoadmapStore.getState().nodeIndex.get(id);
const titleOf = (id: string) => nodeOf(id)?.title ?? "The new node";

function sameCheck(a: NodeCheck, b: NodeCheck): boolean {
	const parts = ({ run, cwd, timeoutSec, files, landedOn, pr }: NodeCheck) =>
		JSON.stringify([
			run,
			cwd,
			timeoutSec,
			files?.changed,
			files?.unchanged,
			landedOn,
			pr,
		]);
	return parts(a) === parts(b);
}

/** What an agent needs to know about a check it asked for or was stopped by. */
function reported(state: CheckState) {
	const node = nodeOf(state.nodeId);
	const check = checkOf(node);
	return {
		...state,
		output: state.state === "passed" ? undefined : state.output,
		title: node?.title,
		command: check?.run ? commandText(check) : undefined,
	};
}

/** Protected files changed: the question goes back to who planned the work. */
function orchestratorsCall(state: CheckState): string {
	const { nodeId, commit, changedSince: from } = state;
	return `Protected files changed (changedFiles), and the orchestrator of this plan decides whether that was right. If you only do the work, stop and report this to it. If you are the orchestrator, read \`git diff ${from} ${commit}\` for those files against what the human asked for. A correction that is right: checkNode({ nodeId: "${nodeId}", correction: "<why the old version was wrong>" }). One that is not: put the files back, commit, and send the work back.`;
}

/** `nodeId`: the node that is to be done. */
function nextStep(nodeId: string, states: CheckState[]): string {
	const finished = states.find(
		(s) =>
			guardAbove(nodeId).has(s.nodeId) &&
			categoryIn(nodeOf(s.nodeId)?.status ?? "") === "done",
	);
	if (finished)
		return `"${titleOf(finished.nodeId)}" is done already, and that does not cover work finished under it later. Set it back to an active status, call checkNode, and finish both.`;
	const names = new Set(states.map((s) => s.state));
	if (names.has("needs-approval"))
		return "The human has to allow this check first: ask them to press Allow on the node in RoadRaven, then call checkNode again.";
	if (names.has("running"))
		return "Still running: call checkNode again to wait for the result.";
	if (names.has("unavailable"))
		return "The check cannot be run here; the reason says why.";
	const touched = states.find((s) => s.changedFiles);
	if (touched) return orchestratorsCall(touched);
	// No command ran: the commit has not landed, or no file changed.
	if (states.every((s) => s.state !== "failed" || s.output === undefined))
		if (names.has("failed"))
			return "The reason says which condition does not hold. Call checkNode again when it does.";
	if (names.has("failed"))
		return "The work is not done. Fix it, commit, and call checkNode again. For a check that failed for a reason outside the work, pass again: true.";
	return "Commit the work, call checkNode, and set the status when it has passed.";
}

/** A node that would be done while these checks have not passed. */
function refusal(nodeId: string, states: CheckState[]): Refusal {
	const without = states.map(({ output: _, ...state }) => reported(state));
	const why = without
		.map((s) => `the check on "${s.title}" is ${s.state}`)
		.join("; ");
	const title = titleOf(nodeId);
	const node = nodeOf(nodeId);
	const data = { nodeId, checks: without };
	const code = "proof_required";
	return node && categoryIn(node.status) === "done"
		? {
				ok: false,
				error: `"${title}" is done, and this write would leave it without proof: ${why}.`,
				code,
				hint: `Set "${title}" back to an active status first. ${nextStep(nodeId, states)}`,
				data,
			}
		: {
				ok: false,
				error: `"${title}" cannot be done yet: ${why}.`,
				code,
				hint: nextStep(nodeId, states),
				data,
			};
}

const locked = (nodeId: string): Refusal => ({
	ok: false,
	error: `The check on "${nodeOf(nodeId)?.title}" cannot be changed or removed by an agent.`,
	code: "check_locked",
	hint: LOCKED_HINT,
	data: { nodeId },
});

/** The open roadmap is a view another program keeps writing (planView.ts). */
const inPlanView = () => isGeneratedView(useRoadmapStore.getState().schema);

/** The main process answers this (planViewGate.ts), unless the view opens now. */
const IN_A_VIEW: Refusal = {
	ok: false,
	error: planViewReason(),
	code: "plan_view_read_only",
	hint: "Read the roadmap with getRoadmap; its nodes name their plan file.",
};

function logOnNode(nodeId: string, meta: Record<string, unknown>): void {
	useEventLogStore.getState().appendEvents([
		{
			nodeId,
			status: nodeOf(nodeId)?.status ?? "unknown",
			source: "claude-code",
			timestamp: new Date().toISOString(),
			meta,
		},
	]);
}

/** A refused move is a caught claim: keep it in the event log. */
function logRefusal(tool: string, refused: Refusal, nodeId: string): Refusal {
	const { code, error } = refused;
	logOnNode(nodeId, { tool, code, label: `Refused: ${error}` });
	return refused;
}

/** The items of a write as node changes, so that checks see the result. */
function changesOf(items: Item[]): NodeChange[] {
	return items.flatMap((item) => {
		const node = nodeOf(item.nodeId);
		if (!node) return [];
		const change: NodeChange = { id: item.nodeId };
		if (item.check) change.check = item.check;
		if (item.git !== undefined) {
			const link = applyGitPatch(node, item.git);
			if (link.ok) change.git = link.git;
		}
		return [change];
	});
}

/** A node whose check agents may not touch: work on it has started. */
const isLocked = (node: Pick<RoadmapNode, "check" | "status">) =>
	!!checkOf(node) &&
	(!!checkOf(node)?.locked || categoryIn(node.status) !== "open");

/** Items that change a check work has started on, or another item's check. */
function lockedItems(items: Item[]): Set<Item> {
	const present = new Map<string, NodeCheck | undefined>();
	return new Set(
		items.filter(({ nodeId, check }) => {
			const node = nodeOf(nodeId);
			const own = node && isLocked(node) ? checkOf(node) : undefined;
			const known = present.get(nodeId) ?? own;
			present.set(nodeId, known ?? check);
			return check && known && !sameCheck(check, known);
		}),
	);
}

/** A done node the write would add, and the checks it needs for that. */
type Claim = { nodeId: string; checkIds: string[]; above?: string };

/**
 * The one rule: a write may not make a node done, or put an unproven check
 * over or under a done one. Comparing the plan before and after catches every
 * way there: a status, a new or moved node, a changed type, an added check.
 */
function newClaims(
	tool: string,
	args: Record<string, unknown>,
	resolveStatus: ResolveStatus,
): Claim[] {
	const nodes = useRoadmapStore.getState().schema?.nodes ?? [];
	const plan = planAfter(tool, args, nodes, resolveStatus);
	if (!plan) return [];
	const isDone = (node: { status: string }) =>
		categoryIn(node.status) === "done";
	const before = doneClaims(planOf(nodes), isDone);
	const guards = guardsIn(plan);
	return [...doneClaims(plan, isDone)]
		.map(([nodeId, checkIds]) => ({
			nodeId,
			checkIds: [...checkIds].filter((id) => !before.get(nodeId)?.has(id)),
			above: guards.get(nodeId) === nodeId ? undefined : guards.get(nodeId),
		}))
		.filter((claim) => claim.checkIds.length > 0);
}

/** Refusals by node, for the claims that no passing check backs. */
async function unbacked(
	claims: Claim[],
	changes: NodeChange[],
): Promise<Map<string, Refusal>> {
	const refusals = new Map<string, Refusal>();
	const ids = [...new Set(claims.flatMap((claim) => claim.checkIds))];
	const unproven = await unprovenOf(
		ids.filter((id) => id !== NEW_NODE),
		new Set(claims.flatMap(({ above }) => above ?? [])),
		changes,
	);
	for (const { nodeId, checkIds } of claims) {
		const states = unproven.filter((s) => checkIds.includes(s.nodeId));
		// The check a new node brings along has never run.
		if (checkIds.includes(NEW_NODE))
			states.push({ nodeId: NEW_NODE, state: "not-run" });
		if (states.length > 0) refusals.set(nodeId, refusal(nodeId, states));
	}
	return refusals;
}

const RETRY: Refusal = {
	ok: false,
	error: "The roadmap kept changing while the checks were looked up.",
	code: "stale_write",
	hint: "Nothing was written. Read the node again and repeat the call.",
};

/** updateNodes answers one report for the whole batch, as its other refusals. */
function batchRefusal(items: Item[], refusals: (Refusal | null)[]): Refusal {
	const failures = refusals.flatMap((refused, index) => {
		if (!refused) return [];
		const { nodeId, status, check } = items[index];
		logRefusal("updateNodes", refused, nodeId);
		const isLock = refused.code === "check_locked";
		return [
			{
				index,
				nodeId,
				code: refused.code,
				field: isLock ? "check" : "status",
				value: isLock ? check : status,
				reason: refused.error,
				data: refused.data,
			},
		];
	});
	const hints = new Set(refusals.flatMap((r) => (r?.hint ? [r.hint] : [])));
	return {
		ok: false,
		error: `Batch rejected: ${failures.length} of ${items.length} item(s) refused. Nothing was applied.`,
		code: "batch_validation_failed",
		hint: [...hints].join(" "),
		data: { failures },
	};
}

/** Work on `nodeId` began under the check on `guard`, whatever its status now. */
const beganUnder = (guard: string, nodeId: string) =>
	!!checkOf(nodeOf(guard))?.startedUnder?.includes(nodeId);

const takenOut = (nodeId: string, guard: string): Refusal => ({
	...locked(guard),
	error: `Work on "${nodeOf(nodeId)?.title ?? nodeId}" has started under the check on "${titleOf(guard)}", so an agent cannot take it out from under that check.`,
	hint: FINISH_THERE,
	data: { nodeId },
});

const hasBegun = (guard: string, nodeId: string) =>
	beganUnder(guard, nodeId) ||
	categoryIn(nodeOf(nodeId)?.status ?? "") !== "open";

type Guards = ReturnType<typeof guardsIn>;

/**
 * A node that work has started on and that this write would take out from
 * under the check that guards it: moved away, or given another one.
 */
function escapes(plan: PlanNode[], after: Guards): Refusal | undefined {
	const nodes = useRoadmapStore.getState().schema?.nodes ?? [];
	for (const [nodeId, guard] of guardsIn(nodes)) {
		if (!guard || guard === after.get(nodeId)) continue;
		if (hasBegun(guard, nodeId)) return takenOut(nodeId, guard);
	}
	return leaves(nodes, plan);
}

/** One that was deleted and is made again somewhere else. */
function comesBack(newId: string, after: Guards): Refusal | undefined {
	if (nodeOf(newId)) return undefined; // the write answers duplicate_id
	const guard = checkedNodeIds().find((id) => beganUnder(id, newId));
	return guard && after.get(NEW_NODE) !== guard
		? takenOut(newId, guard)
		: undefined;
}

function leavesItsCheck(
	args: Record<string, unknown>,
	plan: PlanNode[] | undefined,
): Refusal | undefined {
	if (!plan) return undefined;
	const after = guardsIn(plan);
	const isNew = after.has(NEW_NODE) && args.id !== undefined;
	return (
		(isNew ? comesBack(String(args.id), after) : undefined) ??
		escapes(plan, after)
	);
}

const FINISH_THERE =
	"Finish it where it is, or tell the human what has to change.";

/** The nodes above each node. */
function ancestorsIn(nodes: readonly PlanNode[]): Map<string, string[]> {
	const above = new Map<string, string[]>();
	const walk = (node: PlanNode, path: string[]) => {
		above.set(node.id, path);
		for (const child of node.children ?? []) walk(child, [...path, node.id]);
	};
	for (const node of nodes) walk(node, []);
	return above;
}

/** A started check that is taken from under a node that has to wait for it. */
function leaves(
	nodes: readonly RoadmapNode[],
	plan: PlanNode[],
): Refusal | undefined {
	const after = ancestorsIn(plan);
	for (const [nodeId, above] of ancestorsIn(nodes)) {
		const node = nodeOf(nodeId);
		if (!node || !checkOf(node)?.locked) continue;
		const left = above.find((id) => !after.get(nodeId)?.includes(id));
		if (!left) continue;
		return {
			...locked(nodeId),
			error: `"${titleOf(left)}" cannot be done before the check on "${titleOf(nodeId)}" has passed, so an agent cannot move that node away.`,
			hint: FINISH_THERE,
		};
	}
	return undefined;
}

/** Writes that would get around a check without any move to done. */
function forbidden(
	tool: string,
	args: Record<string, unknown>,
): Refusal | undefined {
	if (inPlanView()) return IN_A_VIEW;
	const node = nodeOf(String(args.nodeId));
	if (!node) return undefined;
	if (tool === "deleteNode") return deleteRefusal(node);
	return tool === "updateNodeType" && args.type === HUMAN_TYPE
		? retypeRefusal(node)
		: undefined;
}

function deleteRefusal(node: RoadmapNode): Refusal | undefined {
	const checked = lockedAtOrUnder(node);
	return checked ? locked(checked) : undefined;
}

/** A guarded node must not become one that only a person judges. */
function retypeRefusal(node: RoadmapNode): Refusal | undefined {
	const nodes = useRoadmapStore.getState().schema?.nodes ?? [];
	const guarded = !checkOf(node) && checksGuarding(nodes, node.id).length > 0;
	if (!guarded || node.type === HUMAN_TYPE) return undefined;
	return {
		...locked(node.id),
		error: `"${node.title}" is guarded by a check, so an agent cannot turn it into a ${HUMAN_TYPE} node, which is not.`,
		hint: `Create a separate ${HUMAN_TYPE} node for what a person has to judge.`,
	};
}

function lockedAtOrUnder(node: RoadmapNode): string | undefined {
	const current = nodeOf(node.id) ?? node;
	if (isLocked(current)) return node.id;
	for (const child of node.children ?? []) {
		const found = lockedAtOrUnder(child);
		if (found) return found;
	}
	return undefined;
}

/** A single-node tool's refusal, or updateNodes' report over its items. */
function answer(
	tool: string,
	args: Record<string, unknown>,
	items: Item[],
	refusals: Map<string, Refusal>,
): Refusal {
	const lockedOnes = lockedItems(items);
	const [first] = [...refusals.values()];
	if (tool !== "updateNodes") {
		const nodeId = targetOf(args);
		return logRefusal(tool, first ?? locked(nodeId), nodeId);
	}
	const perItem: (Refusal | null)[] = items.map((item) =>
		lockedOnes.has(item)
			? locked(item.nodeId)
			: (refusals.get(item.nodeId) ?? null),
	);
	// A parent that an item puts an unproven check under is in no item itself.
	if (first && !perItem.some((r) => r)) perItem[0] = first;
	return batchRefusal(items, perItem);
}

/** A revision no roadmap has: the write is answered with stale_write. */
const NO_REVISION = -1;

/** The refusal of an agent's write that checks forbid, or the revision it is for. */
async function judged(
	tool: string,
	args: Record<string, unknown>,
	resolveIn: ResolveIn,
): Promise<Refusal | number> {
	const { agentRevision, schema } = useRoadmapStore.getState();
	if (!schema) return agentRevision;
	if ((args.expectedRevision ?? agentRevision) !== agentRevision)
		return NO_REVISION;
	const resolveStatus = (input: string) => resolveIn(schema, input);
	const no =
		forbidden(tool, args) ??
		leavesItsCheck(args, planAfter(tool, args, schema.nodes, resolveStatus));
	if (no) return logRefusal(tool, no, targetOf(args));
	const items = itemsOf(args);
	const changes = changesOf(items);
	const current = await judgeCurrent(() =>
		unbacked(newClaims(tool, args, resolveStatus), changes),
	);
	if (!current) return RETRY;
	return current.verdict.size > 0 || lockedItems(items).size > 0
		? answer(tool, args, items, current.verdict)
		: current.revision;
}

/** The node a refusal is logged on. */
const targetOf = (args: Record<string, unknown>) =>
	String(args.nodeId ?? args.parentId);

const itemsOf = (args: Record<string, unknown>) =>
	(args.updates ?? [args]) as Item[];

/** The same check sent again must not drop what the app noted on it. */
function keepNotes(items: Item[]): void {
	for (const item of items) {
		const node = nodeOf(item.nodeId);
		if (item.check && node && isLocked(node)) item.check = checkOf(node);
	}
}

/** The tools that can start work, finish it, or move it under another check. */
const GATED = new Set([
	"createNode",
	"updateNodeStatus",
	"updateNodes",
	"updateNodeType",
	"moveNode",
	"deleteNode",
]);

/**
 * An agent's write, behind the checks. One that is wrong for another reason
 * gets through to `write`, which answers that. `write` gets the revision that
 * was judged as expectedRevision, so it writes to no other.
 */
export function gateAgentWrite(
	tool: string,
	args: Record<string, unknown>,
	resolveIn: ResolveIn,
	write: (args: Record<string, unknown>) => Promise<AgentResult>,
): Promise<AgentResult> {
	if (tool === "saveFileAs") return write(args).finally(noteLateStarts);
	if (!GATED.has(tool)) return write(args);
	return inTurn(async () => {
		const verdict = await judged(
			tool,
			await withStarts(args, resolveIn),
			resolveIn,
		);
		if (typeof verdict !== "number") return verdict;
		const items = itemsOf(args);
		keepNotes(items);
		const result = await write({ ...args, expectedRevision: verdict });
		if (result.ok) await noteStarts(tool, items, result.data);
		return withRevision(result);
	});
}

/**
 * Notes work the checks do not know of yet, before a write can hide that it
 * began. That is a write too, which `expectedRevision` has not to answer for.
 */
async function withStarts(args: Record<string, unknown>, resolveIn: ResolveIn) {
	const current = () => useRoadmapStore.getState().agentRevision;
	const wasCurrent = args.expectedRevision === current();
	const schema = useRoadmapStore.getState().schema ?? {};
	const category = (status: string) =>
		categoryIn(resolveIn(schema, status) ?? status);
	await noteLateStarts(setBackBy(itemsOf(args), category));
	return wasCurrent ? { ...args, expectedRevision: current() } : args;
}

async function noteStarts(tool: string, items: Item[], data: unknown) {
	const made = (data as { nodeId?: string } | undefined)?.nodeId;
	const ids = tool === "createNode" ? [made] : items.map((i) => i.nodeId);
	for (const id of new Set(ids)) if (id) await noteStart(id);
}

/** Noting a start is a write too: answer the revision to go on from. */
function withRevision(result: AgentResult): AgentResult {
	const data = result.ok && (result.data as { revision?: number } | undefined);
	if (!data || data.revision === undefined) return result;
	const revision = useRoadmapStore.getState().agentRevision;
	return { ok: true, data: { ...data, revision } };
}

/**
 * The orchestrator's answer to orchestratorsCall. It lets the protected files
 * stand as they are at the commit that was checked, so that a later change to
 * them asks again; every other condition still has to hold.
 */
function noteCorrection(
	nodeId: string,
	reason: string,
): Promise<Refusal | undefined> {
	return inTurn(async () => {
		if (inPlanView()) return IN_A_VIEW;
		const current = await judgeCurrent(() => checkStates([nodeId]));
		if (!current) return RETRY;
		const [{ state, changedFiles, commit }] = current.verdict;
		const check = checkOf(nodeOf(nodeId));
		if (!check || !changedFiles || !commit)
			return {
				ok: false,
				error: `No correction was noted on "${titleOf(nodeId)}": at this commit checkNode has not asked about a changed file (its own check is ${state}).`,
				code: "invalid_input",
				hint: "Call checkNode without correction first. If it names changedFiles, look at those and answer.",
				data: { nodeId },
			};
		const correction = {
			commit,
			files: changedFiles.slice(0, MOST_FILES),
			reason,
		};
		writeCheck(nodeId, {
			...check,
			corrections: [...(check.corrections ?? []), correction],
		});
		logOnNode(nodeId, {
			tool: "checkNode",
			label: `Tests corrected: ${reason}`,
		});
		return undefined;
	});
}

/** The checkNode tool: run what guards the node and say where it stands. */
export async function checkNodeTool(
	args: Record<string, unknown>,
): Promise<AgentResult> {
	const nodeId = String(args.nodeId);
	const { schema, nodeIndex } = useRoadmapStore.getState();
	if (!schema || !nodeIndex.has(nodeId))
		return {
			ok: false,
			error: `Node '${nodeId}' not found.`,
			code: "node_not_found",
			hint: "Call getRoadmap or findNodes to discover node IDs.",
		};
	const checkIds = checksGuarding(schema.nodes, nodeId);
	if (checkIds.length === 0)
		return {
			ok: true,
			data: {
				nodeId,
				mayBeDone: true,
				checks: [],
				next: "No check guards this node, so done is accepted on your word. If the work should be proven, add one with updateNodes({ updates: [{ nodeId, check }] }).",
			},
		};
	// Before anything runs: an answer is about the files that were asked about.
	const { correction } = args;
	const refused =
		correction !== undefined &&
		(await noteCorrection(nodeId, String(correction)));
	if (refused) return refused;
	await runChecks(checkIds, WAIT_MS, args.again === true || !!correction);
	const states = await checkStates(checkIds, [], guardAbove(nodeId));
	void refreshProof();
	const unproven = states.filter(
		(s) => s.state !== "passed" && s.state !== "accepted",
	);
	return {
		ok: true,
		data: {
			nodeId,
			mayBeDone: unproven.length === 0,
			checks: states.map(reported),
			next:
				unproven.length > 0
					? nextStep(nodeId, unproven)
					: states.some((s) => s.state === "accepted")
						? "The node may be done: every check passed, or the human accepted the node without."
						: "Every check passed for the current commit: the node may be done.",
		},
	};
}
