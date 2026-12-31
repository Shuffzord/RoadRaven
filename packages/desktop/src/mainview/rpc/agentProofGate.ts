// Agent writes against node checks (docs/node-proof.md). agentRpcHandler asks
// here before it applies a write, and hands over the checkNode tool.
import {
	checkedIdsIn,
	checksGuarding,
	guardAt,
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
import { categoryOf } from "../../../../../packages/core/src/statusCategory";
import { type CheckState, commandText } from "../../../../../shared/checks";
import { isPlanView } from "../../planView";
import {
	type NodeChange,
	refreshProof,
	runChecks,
	startedCheck,
} from "../lib/checks";
import {
	checksForMove,
	noteStart,
	startsWork,
	unprovenOf,
} from "../lib/proofGate";
import { useEventLogStore } from "../store/eventLogStore";
import { useRoadmapStore } from "../store/roadmapStore";
import type { AgentResult } from "./agentRpcHandler";

type Refusal = Extract<AgentResult, { ok: false }>;
type ResolveStatus = (input: string) => string | undefined;
type StatusSource = Pick<RoadmapSchema, "statusConfig">;
type Item = {
	nodeId: string;
	status?: string;
	check?: NodeCheck;
	git?: GitLinkPatch | null;
};

/** Under the MCP server's 30 s request limit. */
const WAIT_MS = 20_000;

const LOCKED_HINT =
	"Work on this node has started, so only the human can change or remove its check, in RoadRaven's side panel. Tell them what is wrong with it.";

const nodeOf = (id: string) => useRoadmapStore.getState().nodeIndex.get(id);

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

function refusal(nodeId: string, states: CheckState[]): Refusal {
	const without = states.map(({ output: _, ...state }) => reported(state));
	return {
		ok: false,
		error: `"${nodeOf(nodeId)?.title ?? nodeId}" cannot be done yet: ${without
			.map((s) => `the check on "${s.title}" is ${s.state}`)
			.join("; ")}.`,
		code: "proof_required",
		hint: nextStep(states),
		data: { nodeId, checks: without },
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

/** Why each item is refused, in item order. */
async function refusalsOf(
	items: Item[],
	resolveStatus: ResolveStatus,
): Promise<(Refusal | null)[]> {
	const changes = changesOf(items);
	const lockedOnes = lockedItems(items);
	return Promise.all(
		items.map(async (item) => {
			if (lockedOnes.has(item)) return locked(item.nodeId);
			const target = item.status && resolveStatus(item.status);
			const checkIds = target
				? checksForMove(item.nodeId, target, changes)
				: [];
			const states = await unprovenOf(checkIds, changes);
			return states.length > 0 ? refusal(item.nodeId, states) : null;
		}),
	);
}

/** Note the starting commit on the checks of items that start work. */
async function noteStarts(items: Item[], resolveStatus: ResolveStatus) {
	const wanted = new Map<string, string>();
	for (const { nodeId, status } of items)
		if (status) wanted.set(nodeId, resolveStatus(status) ?? "");
	for (const item of items) {
		const node = nodeOf(item.nodeId);
		if (node) await noteItemStart(item, node, wanted.get(node.id));
	}
}

async function noteItemStart(
	item: Item,
	node: RoadmapNode,
	status = node.status,
) {
	const starts = categoryIn(status) !== "open";
	// The same check sent again must not drop what the app noted on it.
	if (item.check && isLocked(node)) item.check = node.check;
	else if (item.check && starts)
		item.check = await startedCheck(item.check, branchOf(item.git, node));
	else if (startsWork(node.id, status)) await noteStart(node.id);
}

const branchOf = (git: Item["git"], node?: RoadmapNode) =>
	(git?.branch ?? node?.git?.branch) as string | undefined;

const categoryIn = (status: string) =>
	categoryOf(useRoadmapStore.getState().schema ?? {}, status);

async function gateItems(
	items: Item[],
	resolveStatus: ResolveStatus,
	refuse: (refusals: (Refusal | null)[]) => Refusal,
): Promise<Refusal | null> {
	const refusals = await refusalsOf(items, resolveStatus);
	if (refusals.some((r) => r !== null)) return refuse(refusals);
	await noteStarts(items, resolveStatus);
	return null;
}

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

/** createNode: a new node is work that has not been checked. */
async function gateCreate(
	args: Record<string, unknown>,
	resolveStatus: ResolveStatus,
): Promise<Refusal | null> {
	const status = resolveStatus(String(args.status ?? "open"));
	const category = status && categoryIn(status);
	if (!category || category === "open") return null;
	const check = args.check as NodeCheck | undefined;
	if (check)
		args.check = await startedCheck(check, branchOf(args.git as Item["git"]));
	if (category !== "done") return null;
	if (check)
		return {
			ok: false,
			error: "A new node with a check cannot start as done.",
			code: "proof_required",
			hint: "Create it in an open status, and set it active when work starts.",
		};
	return args.type === HUMAN_TYPE ? null : guardedParent(String(args.parentId));
}

async function guardedParent(parentId: string): Promise<Refusal | null> {
	const nodes = useRoadmapStore.getState().schema?.nodes ?? [];
	const guard = guardAt(nodes, parentId);
	const states = await unprovenOf(guard ? [guard] : []);
	return guard && states.length > 0 ? refusal(guard, states) : null;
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
	const resolveStatus = (input: string) => resolveIn(schema, input);
	const nodeId = String(args.nodeId);
	const written = [args, ...((args.updates ?? []) as Item[])];
	if (inPlanView() && written.some((item) => item.check)) return NOT_IN_A_VIEW;
	switch (tool) {
		case "createNode": {
			const refused = await gateCreate(args, resolveStatus);
			return refused && logRefusal(tool, refused, String(args.parentId));
		}
		case "updateNodeStatus":
			return gateItems(
				[{ nodeId, status: String(args.status) }],
				resolveStatus,
				([refused]) => logRefusal(tool, refused as Refusal, nodeId),
			);
		case "updateNodes": {
			const items = args.updates as Item[];
			return gateItems(items, resolveStatus, (refusals) =>
				batchRefusal(items, refusals),
			);
		}
		case "deleteNode": {
			const node = nodeOf(nodeId);
			const isStarted = ({ id }: { id: string }) => {
				const below = nodeOf(id);
				return !!below && isLocked(below);
			};
			const [checked] = node ? checkedIdsIn(node, isStarted) : [];
			return checked ? logRefusal(tool, locked(checked), nodeId) : null;
		}
		default:
			return null;
	}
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
