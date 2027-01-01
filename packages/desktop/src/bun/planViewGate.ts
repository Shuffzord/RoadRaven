/**
 * The view of another tool's plan files (../planView) follows those files, so
 * an agent's edit to it would be undone: refuse it and name the file to edit.
 */
import { readFileSync } from "node:fs";
import { isGeneratedView, planViewReason } from "../planView";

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

/** The roadmap at `path` when the command generated it, else null. */
function readView(path: string): { nodes: ViewNode[] } | null {
	try {
		const doc = JSON.parse(readFileSync(path, "utf-8"));
		return isGeneratedView(doc) ? doc : null;
	} catch {
		return null;
	}
}

/** A view takes no status but its plan files': events for it are not kept. */
export const isViewFile = (path: string): boolean => readView(path) !== null;

/** Why `method` is refused on the roadmap at `path`, or null when it is not. */
export function planViewRefusal(
	method: string,
	args: Record<string, unknown>,
	path: string | null,
): string | null {
	// A roadmap saved over a view would take its place: the view stops there.
	if (method === "saveFileAs" && isViewFile(String(args.path)))
		return "That file is the view of other tools' plan files. Save the roadmap under another name.";
	if (!path || !EDITS.has(method)) return null;
	const view = readView(path);
	if (!view) return null;
	return planViewReason(find(view.nodes, targetOf(args))?.metadata?.source);
}
