// Agent writes against node checks (docs/node-proof.md). agentRpcHandler asks
// here before it applies a write, and hands over the checkNode tool.
import {
	checksGuarding,
	doneClaims,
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
import { isPlanView } from "../../planView";
import {
	type NodeChange,
	refreshProof,
	runChecks,
	startedCheck,
} from "../lib/checks";
import { NEW_NODE, planAfter, planOf, type WriteItem } from "../lib/planAfter";
import {
	categoryIn,
	judgeCurrent,
	startsWork,
	unprovenOf,
} from "../lib/proofGate";
import { useEventLogStore } from "../store/eventLogStore";
import { useRoadmapStore } from "../store/roadmapStore";
import type { AgentResult } from "./agentRpcHandler";

type Refusal = Extract<AgentResult, { ok: false }>;
type ResolveStatus = (input: string) => string | undefined;
type StatusSource = Pick<RoadmapSchema, "statusConfig">;
type Item = WriteItem & { git?: GitLinkPatch | null };

/** Under the MCP server's 30 s request limit. */
const WAIT_MS = 20_000;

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
	return {
		...state,
		output: state.state === "passed" ? undefined : state.output,
		title: node?.title,
		command: node?.check?.run ? commandText(node.check) : undefined,
	};
}

function nextStep(states: CheckState[]): string {
	const names = new Set(states.map((s) => s.state));
	if (names.has("needs-approval"))
		return "The human has to allow this check first: ask them to press Allow on the node in RoadRaven, then call checkNode again.";
	if (names.has("running"))
		return "Still running: call checkNode again to wait for the result.";
	if (names.has("unavailable"))
		return "The check cannot be run here; the reason says why.";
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
				hint: `Set "${title}" back to an active status first. ${nextStep(states)}`,
				data,
			}
		: {
				ok: false,
				error: `"${title}" cannot be done yet: ${why}.`,
				code,
				hint: nextStep(states),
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
const inPlanView = () => isPlanView(useRoadmapStore.getState().filePath ?? "");

const NOT_IN_A_VIEW: Refusal = {
	ok: false,
	error:
		"This roadmap is a view of another tool's plan files, so a check on it would be lost the next time they change.",
	code: "invalid_input",
	hint: "Leave check out. To work with checks, plan in a roadmap of your own.",
};

/** A refused move is a caught claim: keep it in the event log. */
function logRefusal(tool: string, refused: Refusal, nodeId: string): Refusal {
	useEventLogStore.getState().appendEvents([
		{
			nodeId,
			status: nodeOf(nodeId)?.status ?? "unknown",
			source: "claude-code",
			timestamp: new Date().toISOString(),
			meta: { tool, code: refused.code, label: `Refused: ${refused.error}` },
		},
	]);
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
	!!node.check && (!!node.check.locked || categoryIn(node.status) !== "open");

/** Items that change a check work has started on, or another item's check. */
function lockedItems(items: Item[]): Set<Item> {
	const present = new Map<string, NodeCheck | undefined>();
	return new Set(
		items.filter(({ nodeId, check }) => {
			const node = nodeOf(nodeId);
			const own = node && isLocked(node) ? node.check : undefined;
			const known = present.get(nodeId) ?? own;
			present.set(nodeId, known ?? check);
			return check && known && !sameCheck(check, known);
		}),
	);
}

/** A done node the write would add, and the checks it needs for that. */
type Claim = { nodeId: string; checkIds: string[] };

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
	return [...doneClaims(plan, isDone)]
		.map(([nodeId, checkIds]) => ({
			nodeId,
			checkIds: [...checkIds].filter((id) => !before.get(nodeId)?.has(id)),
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

const branchOf = (git: Item["git"], node?: RoadmapNode) =>
	(git?.branch ?? node?.git?.branch) as string | undefined;

/** The status each named node ends in; "" for a new one that names none. */
function finalStatuses(items: Item[], resolveStatus: ResolveStatus) {
	const statuses = new Map(
		items.map(({ nodeId }) => [nodeId, nodeOf(nodeId)?.status ?? ""]),
	);
	for (const { nodeId, status } of items)
		if (status) statuses.set(nodeId, resolveStatus(status) ?? "");
	return statuses;
}

/** The check that work starts on with this item, if any. */
function checkToStart(item: Item, status: string): NodeCheck | undefined {
	// A new node without a status starts open.
	if (status === "" || categoryIn(status) === "open") return undefined;
	if (item.check) return item.check;
	return startsWork(item.nodeId, status)
		? nodeOf(item.nodeId)?.check
		: undefined;
}

/**
 * Lock the checks of nodes that this write starts work on, with the commit
 * they start at. Answers the writes to do once the gate has let it through.
 */
async function startedChecks(
	items: Item[],
	resolveStatus: ResolveStatus,
): Promise<(() => void)[]> {
	const statuses = finalStatuses(items, resolveStatus);
	return Promise.all(
		items.map(async (item) => {
			const node = nodeOf(item.nodeId);
			// The same check sent again must not drop what the app noted on it.
			if (item.check && node && isLocked(node))
				return () => {
					item.check = node.check;
				};
			const check = checkToStart(item, statuses.get(item.nodeId) ?? "");
			if (!check) return () => undefined;
			const started = await startedCheck(check, branchOf(item.git, node));
			return () => {
				if (item.check) item.check = started;
				// In place, as the status write that follows is: it saves both.
				else if (node) node.check = started;
			};
		}),
	);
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

/** Writes that would get around a check without any move to done. */
function forbidden(
	tool: string,
	args: Record<string, unknown>,
): Refusal | undefined {
	const written = [args, ...((args.updates ?? []) as Item[])];
	if (inPlanView() && written.some((item) => item.check)) return NOT_IN_A_VIEW;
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
	const guarded = !node.check && checksGuarding(nodes, node.id).length > 0;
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
		const nodeId = String(args.nodeId ?? args.parentId);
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

/**
 * The refusal of an agent's write that checks forbid, or null. A write that
 * is wrong for another reason passes: the dispatcher answers that one.
 */
export async function gateAgentWrite(
	tool: string,
	args: Record<string, unknown>,
	resolveIn: (schema: StatusSource, input: string) => string | undefined,
): Promise<AgentResult | null> {
	const { agentRevision, schema } = useRoadmapStore.getState();
	const expected = args.expectedRevision;
	if (!schema || (typeof expected === "number" && expected !== agentRevision))
		return null;
	const no = forbidden(tool, args);
	if (no) return logRefusal(tool, no, String(args.nodeId ?? args.parentId));
	const resolveStatus = (input: string) => resolveIn(schema, input);
	const items = (args.updates ?? [args]) as Item[];
	const changes = changesOf(items);
	const verdict = await judgeCurrent(async () => ({
		starts: STARTS_WORK.has(tool)
			? await startedChecks(items, resolveStatus)
			: [],
		refusals: await unbacked(newClaims(tool, args, resolveStatus), changes),
	}));
	if (!verdict) return RETRY;
	if (verdict.refusals.size > 0 || lockedItems(items).size > 0)
		return answer(tool, args, items, verdict.refusals);
	for (const write of verdict.starts) write();
	return null;
}

const STARTS_WORK = new Set(["createNode", "updateNodeStatus", "updateNodes"]);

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
				next: "No check guards this node, so done would be a claim without proof. Give it one with updateNodes({ updates: [{ nodeId, check }] }).",
			},
		};
	const states = await runChecks(checkIds, WAIT_MS, args.again === true);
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
					? nextStep(unproven)
					: "Every check passed for the current commit: the node may be done.",
		},
	};
}
