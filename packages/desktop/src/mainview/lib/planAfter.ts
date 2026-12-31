// The open roadmap as an agent's write would leave it, as far as node checks
// care: who is where, of what type, done or not, with a check or not
// (docs/node-proof.md). Nothing here writes the store.
import {
	type CheckedNode,
	HUMAN_TYPE,
	type NodeCheck,
} from "../../../../../packages/core/src/check";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";

export interface PlanNode extends CheckedNode {
	status: string;
	children?: PlanNode[];
}

/** Stands for the id of a node that createNode is about to make; no real id. */
export const NEW_NODE = "(new node)";

type Change = Partial<Pick<PlanNode, "status" | "type" | "check">>;

export function planOf(
	nodes: readonly RoadmapNode[],
	changes: ReadonlyMap<string, Change> = new Map(),
): PlanNode[] {
	return nodes.map(({ id, status, type, check, children }) => ({
		id,
		status,
		type,
		check,
		...changes.get(id),
		children: children && planOf(children, changes),
	}));
}

function find(nodes: PlanNode[], id: string): PlanNode | undefined {
	for (const node of nodes) {
		const found = node.id === id ? node : find(node.children ?? [], id);
		if (found) return found;
	}
	return undefined;
}

function take(nodes: PlanNode[], id: string): PlanNode | undefined {
	const at = nodes.findIndex((node) => node.id === id);
	if (at >= 0) return nodes.splice(at, 1)[0];
	for (const node of nodes) {
		const taken = take(node.children ?? [], id);
		if (taken) return taken;
	}
	return undefined;
}

function put(plan: PlanNode[], parentId: string, node: PlanNode): PlanNode[] {
	const parent = find(plan, parentId);
	if (parent) parent.children = [...(parent.children ?? []), node];
	return plan;
}

export interface WriteItem {
	nodeId: string;
	status?: string;
	check?: NodeCheck;
}

/** What each item changes; later items of a node add to earlier ones. */
function itemChanges(
	items: WriteItem[],
	resolveStatus: (input: string) => string | undefined,
): Map<string, Change> {
	const changes = new Map<string, Change>();
	for (const { nodeId, status, check } of items) {
		const next = status === undefined ? undefined : resolveStatus(status);
		changes.set(nodeId, {
			...changes.get(nodeId),
			...(next === undefined ? {} : { status: next }),
			...(check ? { check } : {}),
		});
	}
	return changes;
}

/** The plan after a tool call; undefined for a tool that changes none of it. */
export function planAfter(
	tool: string,
	args: Record<string, unknown>,
	nodes: readonly RoadmapNode[],
	resolveStatus: (input: string) => string | undefined,
): PlanNode[] | undefined {
	const nodeId = String(args.nodeId);
	switch (tool) {
		case "updateNodeStatus":
		case "updateNodes": {
			const items = (args.updates ?? [args]) as WriteItem[];
			return planOf(nodes, itemChanges(items, resolveStatus));
		}
		case "updateNodeType":
			return planOf(nodes, new Map([[nodeId, { type: String(args.type) }]]));
		case "createNode": {
			const type = args.type as string | undefined;
			return put(planOf(nodes), String(args.parentId), {
				id: NEW_NODE,
				status: resolveStatus(String(args.status ?? "open")) ?? "",
				// Nobody has looked at it yet, so it is no person's judgement.
				type: type === HUMAN_TYPE ? undefined : type,
				check: args.check as NodeCheck | undefined,
			});
		}
		case "moveNode": {
			const plan = planOf(nodes);
			const moved = take(plan, nodeId);
			return moved && put(plan, String(args.newParentId), moved);
		}
		default:
			return undefined;
	}
}
