/**
 * The view of another tool's plan files (../planView) follows those files, so
 * an agent's edit to it would be undone: refuse it and name the file to edit.
 */
import { readFileSync } from "node:fs";
import { isPlanView, planViewReason } from "../planView";

const EDITS = new Set([
	"updateNodeStatus",
	"createNode",
	"renameNode",
	"updateNodeType",
	"updateNodeNotes",
	"updateNodeMetadata",
	"updateNodes",
	"moveNode",
	"deleteNode",
]);

interface ViewNode {
	id: string;
	metadata?: { source?: string };
	children?: ViewNode[];
}

/** The node an edit is aimed at, whichever way the tool names it. */
function targetOf(args: Record<string, unknown>): unknown {
	const first = (args.updates as { nodeId?: unknown }[] | undefined)?.[0];
	return args.nodeId ?? args.parentId ?? first?.nodeId;
}

function find(nodes: ViewNode[], id: unknown): ViewNode | undefined {
	for (const node of nodes) {
		const found = node.id === id ? node : find(node.children ?? [], id);
		if (found) return found;
	}
	return undefined;
}

function sourceOf(path: string, id: unknown): string | undefined {
	try {
		const view = JSON.parse(readFileSync(path, "utf-8")) as {
			nodes: ViewNode[];
		};
		return find(view.nodes, id)?.metadata?.source;
	} catch {
		return undefined;
	}
}

/** Why `method` is refused on the roadmap at `path`, or null when it is not. */
export function planViewRefusal(
	method: string,
	args: Record<string, unknown>,
	path: string | null,
): string | null {
	// Saving a roadmap over a view would lose it, checks and all.
	if (method === "saveFileAs" && isPlanView(String(args.path)))
		return "That path belongs to the view of other tools' plan files, which would overwrite this roadmap. Save it outside .roadraven.";
	if (!path || !EDITS.has(method) || !isPlanView(path)) return null;
	return planViewReason(sourceOf(path, targetOf(args)));
}
