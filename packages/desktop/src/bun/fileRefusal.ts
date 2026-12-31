// What an agent may not do because of the file it is about: edit a generated
// view, or save another roadmap over one whose checks are in force
// (docs/node-proof.md).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type CheckedNode, checkOf } from "../../../../packages/core/src/check";
import { planViewRefusal } from "./planViewGate";

interface FileRefusal {
	code: string;
	message: string;
	hint?: string;
}

const hasStarted = (node: CheckedNode): boolean =>
	!!checkOf(node)?.locked || !!node.children?.some(hasStarted);

function holdsStartedChecks(path: string): boolean {
	try {
		const { nodes } = JSON.parse(readFileSync(path, "utf-8")) as {
			nodes: CheckedNode[];
		};
		return nodes.some(hasStarted);
	} catch {
		return false; // no such file, or no roadmap
	}
}

/** Why `method` is refused while the roadmap at `open` is open, or null. */
export function fileRefusal(
	method: string,
	args: Record<string, unknown>,
	open: string | null,
): FileRefusal | null {
	const message = planViewRefusal(method, args, open);
	if (message) return { code: "plan_view_read_only", message };
	if (method !== "saveFileAs") return null;
	const path = resolve(String(args.path));
	if (open && resolve(open) === path) return null;
	return holdsStartedChecks(path)
		? {
				code: "check_locked",
				message:
					"That file is a roadmap with checks that work has started on, so an agent cannot save another roadmap over it.",
				hint: "Save under another name, or call openFile to work on that roadmap.",
			}
		: null;
}
