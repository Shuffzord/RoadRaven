/**
 * Node checks: what a node needs before it may be done (docs/node-proof.md).
 *
 * Kept free of imports from schema.ts so schema.ts can use it without a cycle.
 * Nothing here runs a command or reads git; the desktop's main process does.
 */
import { z } from "zod";

// No control, bidirectional or invisible characters: what a person reads in
// the approval window is what runs.
const visible = (max: number) =>
	z
		.string()
		.min(1)
		.max(max)
		.regex(/^\P{C}+$/u, "must not hold control or invisible characters");

// git's glob: it knows * ** ? [abc], and reads the rest as plain text, so a
// pattern with braces or "not" would match nothing and hold for ever.
const Patterns = z
	.array(
		visible(500).regex(
			/^[^!/{},][^{},]*$/,
			"must be a git pattern from the project folder, without { } , or a leading ! or /: list several patterns instead",
		),
	)
	.min(1)
	.max(50);

/** Short enough to be read whole in the approval window. */
const COMMAND_MAX = 1000;

const CONDITIONS = ["run", "files", "landedOn", "pr"] as const;

const relativeFolder = (path: string) =>
	!/^([/\\]|[A-Za-z]:)/.test(path) && !path.split(/[/\\]/).includes("..");

/** The conditions a writer may send; the app adds `locked` and `base`. */
export const NewNodeCheckSchema = z
	.strictObject({
		// argv, run without a shell.
		run: z
			.array(visible(COMMAND_MAX))
			.min(1)
			.refine(
				(argv) => argv.join(" ").length <= COMMAND_MAX,
				`must be at most ${COMMAND_MAX} characters: put a longer command in a script`,
			)
			.optional(),
		// Folder of `run`, relative to the project.
		cwd: visible(500)
			.refine(relativeFolder, "must be a folder inside the project")
			.optional(),
		timeoutSec: z.number().int().min(1).max(3600).optional(),
		files: z
			.strictObject({
				changed: Patterns.optional(),
				unchanged: Patterns.optional(),
			})
			.refine((f) => f.changed || f.unchanged, "needs changed or unchanged")
			.optional(),
		// A branch the current commit must be on.
		landedOn: visible(200)
			.regex(/^[A-Za-z0-9][\w./-]*$/, "must be a branch name")
			.optional(),
		pr: z.enum(["merged", "checks-passed"]).optional(),
	})
	.refine(
		(c) => CONDITIONS.some((key) => c[key] !== undefined),
		`needs at least one of ${CONDITIONS.join(", ")}`,
	);

/** A check as the roadmap file holds it. */
export const NodeCheckSchema = NewNodeCheckSchema.safeExtend({
	// Written by the app when the node first leaves its open status. From then on
	// agents cannot change the check, and `base` is the commit it counts from.
	locked: z.literal(true).optional(),
	base: z
		.string()
		.regex(/^[0-9a-f]{40,64}$/)
		.optional(),
});

export type NewNodeCheck = z.infer<typeof NewNodeCheckSchema>;
export type NodeCheck = z.infer<typeof NodeCheckSchema>;

/** The node type whose "done" is a person's own judgement. */
export const HUMAN_TYPE = "uat";

type CheckedNode = {
	id: string;
	type?: string;
	check?: NodeCheck;
	children?: CheckedNode[];
};

function pathTo(nodes: readonly CheckedNode[], id: string): CheckedNode[] {
	for (const node of nodes) {
		if (node.id === id) return [node];
		const below = pathTo(node.children ?? [], id);
		if (below.length > 0) return [node, ...below];
	}
	return [];
}

/**
 * Done nodes nothing vouches for: no check on or above them, and no person's
 * judgement. Only in a plan that uses checks; elsewhere that is just normal.
 */
export function uncheckedDone(
	nodes: readonly CheckedNode[],
	isDone: (node: CheckedNode) => boolean,
): string[] {
	const found: string[] = [];
	let checks = 0;
	const walk = (node: CheckedNode) => {
		if (node.check) {
			checks += checkedIdsIn(node).length;
			return;
		}
		// A parent is as proven as what is under it.
		const isLeaf = !node.children?.length;
		if (isLeaf && node.type !== HUMAN_TYPE && isDone(node)) found.push(node.id);
		node.children?.forEach(walk);
	};
	nodes.forEach(walk);
	return checks > 0 ? found : [];
}

/** The ids of the nodes at and under `node` that have a check. */
export function checkedIdsIn(
	node: CheckedNode,
	hasCheck: (node: CheckedNode) => boolean = (n) => n.check !== undefined,
): string[] {
	const below = (node.children ?? []).flatMap((c) => checkedIdsIn(c, hasCheck));
	return hasCheck(node) ? [node.id, ...below] : below;
}

/**
 * The nearest node at or above `nodeId` that has a check: it guards every
 * node below it without one of its own.
 */
export function guardAt(
	nodes: readonly CheckedNode[],
	nodeId: string,
	hasCheck: (node: CheckedNode) => boolean = (n) => n.check !== undefined,
): string | undefined {
	return pathTo(nodes, nodeId).reverse().find(hasCheck)?.id;
}

/**
 * The nodes whose checks must have passed before `nodeId` may be done: its
 * own, else its nearest ancestor's (not for a `uat` node), and every one
 * below it. Empty when nothing guards the node.
 */
export function checksGuarding(
	nodes: readonly CheckedNode[],
	nodeId: string,
	hasCheck: (node: CheckedNode) => boolean = (n) => n.check !== undefined,
): string[] {
	const node = pathTo(nodes, nodeId).at(-1);
	if (!node) return [];
	const own = checkedIdsIn(node, hasCheck);
	if (hasCheck(node) || node.type === HUMAN_TYPE) return own;
	const guard = guardAt(nodes, nodeId, hasCheck);
	return guard ? [guard, ...own] : own;
}
