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
		visible(200).regex(
			/^[^!/{},][^{},]*$/,
			"must be a git pattern from the project folder, without { } , or a leading ! or /: list several patterns instead",
		),
	)
	.min(1)
	.max(20);

/** Short enough to be read whole in the approval window. */
const COMMAND_MAX = 1000;

const CONDITIONS = ["run", "files", "landedOn", "pr"] as const;

const relativeFolder = (path: string) =>
	!/^([/\\]|[A-Za-z]:)/.test(path) && !path.split(/[/\\]/).includes("..");

const Commit = z.string().regex(/^[0-9a-f]{40,64}$/);

/** Why an orchestrator lets a changed protected file stand. */
export const CorrectionReasonSchema = visible(500).regex(/\S/, "says nothing");

/** Protected files (files.unchanged) that were accepted as they are at `commit`. */
const CorrectionSchema = z.strictObject({
	commit: Commit,
	files: z.array(z.string()),
	reason: CorrectionReasonSchema,
});

/** The conditions a writer may send; the app adds the keys of NodeCheckSchema. */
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
	base: Commit.optional(),
	// The ids of the nodes below on which work began under this check. A status
	// can be set back; that it began under this check cannot.
	startedUnder: z.array(z.string()).optional(),
	// Oldest first; files.unchanged counts from the last one's commit.
	corrections: z.array(CorrectionSchema).optional(),
});

export type NewNodeCheck = z.infer<typeof NewNodeCheckSchema>;
export type NodeCheck = z.infer<typeof NodeCheckSchema>;

const KEYS = new Set(Object.keys(NodeCheckSchema.shape));

/**
 * Whether a `check` in a roadmap file is something else of that name, which the
 * app leaves alone. One with any key of ours is ours, so that a check with a
 * mistake in it is reported and does not quietly guard nothing.
 */
const isForeign = (value: unknown): boolean =>
	typeof value !== "object" ||
	value === null ||
	Array.isArray(value) ||
	!Object.keys(value).some((key) => KEYS.has(key));

/** The `check` key of a node: a check, or a foreign value of any kind. */
export const NodeCheckFieldSchema = z.unknown().superRefine((value, ctx) => {
	if (isForeign(value)) return;
	const { error } = NodeCheckSchema.safeParse(value);
	for (const { path, message } of error?.issues ?? [])
		ctx.addIssue({ code: "custom", path, message });
});

/** A node's check; none when the key holds something foreign. */
export const checkOf = (node: { check?: unknown } | undefined) =>
	isForeign(node?.check) ? undefined : (node?.check as NodeCheck);

/** The node type whose "done" is a person's own judgement. */
export const HUMAN_TYPE = "uat";

export type CheckedNode = {
	id: string;
	type?: string;
	check?: unknown;
	children?: CheckedNode[];
};

const withFirst = (first: string | undefined, rest: string[]) =>
	first === undefined ? rest : [first, ...rest];

/** Whose check guards a node: its own, else the nearest above, not for `uat`. */
const guardOf = (node: CheckedNode, above: string | undefined) =>
	checkOf(node) ? node.id : node.type === HUMAN_TYPE ? undefined : above;

/** For every node of a plan, the id of the node whose check guards it. */
export function guardsIn(
	nodes: readonly CheckedNode[],
): Map<string, string | undefined> {
	const guards = new Map<string, string | undefined>();
	const walk = (node: CheckedNode, above: string | undefined) => {
		guards.set(node.id, guardOf(node, above));
		for (const child of node.children ?? [])
			walk(child, checkOf(node) ? node.id : above);
	};
	for (const node of nodes) walk(node, undefined);
	return guards;
}

/**
 * What the done nodes of a plan claim: for each, the ids of the nodes whose
 * checks must have passed. That is the one that guards it and every one below. A
 * node that nothing guards claims nothing and has an empty set.
 */
export function doneClaims<T extends CheckedNode>(
	nodes: readonly T[],
	isDone: (node: T) => boolean,
): Map<string, Set<string>> {
	const claims = new Map<string, Set<string>>();
	const walk = (node: T, guard: string | undefined): string[] => {
		const own = checkOf(node) ? node.id : undefined;
		const below = ((node.children ?? []) as T[]).flatMap((child) =>
			walk(child, own ?? guard),
		);
		if (isDone(node)) {
			// Two nodes with one id share their claims, so neither hides the other's.
			const shared = claims.get(node.id) ?? [];
			claims.set(
				node.id,
				new Set([...shared, ...withFirst(guardOf(node, guard), below)]),
			);
		}
		return withFirst(own, below);
	};
	for (const node of nodes) walk(node, undefined);
	return claims;
}

/** The nodes whose checks must have passed before `nodeId` may be done. */
export function checksGuarding(
	nodes: readonly CheckedNode[],
	nodeId: string,
): string[] {
	return [...(doneClaims(nodes, (n) => n.id === nodeId).get(nodeId) ?? [])];
}
