/**
 * Status categories (D-1). A roadmap defines its own statuses in
 * statusConfig; every status belongs to one of four fixed categories, and app
 * logic asks for the category, never for a status id.
 *
 * Kept free of imports from schema.ts so schema.ts can use it without a cycle.
 */

export const STATUS_CATEGORIES = ["open", "active", "waiting", "done"] as const;

export type StatusCategory = (typeof STATUS_CATEGORIES)[number];

/** The shape of a statusConfig entry the helpers need. */
type StatusEntry = {
	readonly id: string;
	readonly label?: string;
	readonly color?: string;
	readonly category?: StatusCategory;
};

/** A status entry with its category resolved. */
type ResolvedStatus = StatusEntry & { readonly category: StatusCategory };

/** Anything carrying a roadmap's statusConfig (a RoadmapSchema). */
type WithStatusConfig = { readonly statusConfig?: readonly StatusEntry[] };

/**
 * The status set of a file without statusConfig: the four statuses every file
 * had before categories. They stay valid in every roadmap and give their
 * category to an entry with the same id that leaves it out.
 */
export const LEGACY_STATUS_CONFIG = [
	{ id: "not-started", label: "Not Started", category: "open" },
	{ id: "in-progress", label: "In Progress", category: "active" },
	{ id: "completed", label: "Completed", category: "done" },
	{ id: "blocked", label: "Blocked", category: "waiting" },
] as const satisfies readonly StatusEntry[];

/** The status set a new roadmap starts with (D-2). */
export const NEW_ROADMAP_STATUS_CONFIG = [
	{ id: "not-started", label: "Not Started", category: "open" },
	{ id: "building", label: "Building", category: "active" },
	{ id: "review", label: "Review", category: "active" },
	{ id: "blocked", label: "Blocked", category: "waiting" },
	{ id: "completed", label: "Completed", category: "done" },
] as const satisfies readonly StatusEntry[];

/**
 * Load-time question: may a node of this roadmap carry the status id? True for
 * every statusConfig entry and for the four built-in ids, so a file that
 * opened before keeps opening.
 */
export function isKnownStatus(schema: WithStatusConfig, statusId: string) {
	return categoryOf(schema, statusId) !== undefined;
}

/**
 * The category of a status in this roadmap: the entry's own category, else
 * the built-in default for the four known ids, else `open` for an entry
 * written before categories existed. Undefined for an id the roadmap does not
 * know.
 */
export function categoryOf(
	schema: WithStatusConfig,
	statusId: string,
): StatusCategory | undefined {
	const entry = schema.statusConfig?.find((e) => e.id === statusId);
	const builtIn = LEGACY_STATUS_CONFIG.find((e) => e.id === statusId)?.category;
	return entry ? (entry.category ?? builtIn ?? "open") : builtIn;
}

/**
 * The roadmap's statuses for writers and menus: its statusConfig entries with
 * categories resolved, or the four built-in ones when it has none.
 */
export function statusListOf(
	schema: WithStatusConfig,
): readonly ResolvedStatus[] {
	const entries = schema.statusConfig ?? [];
	if (entries.length === 0) return LEGACY_STATUS_CONFIG;
	return entries.map((e) => ({
		...e,
		category: categoryOf(schema, e.id) ?? "open",
	}));
}

/** Strict question for writers: does this roadmap's status list declare the id? */
export function isDeclaredStatus(schema: WithStatusConfig, statusId: string) {
	return statusListOf(schema).some((e) => e.id === statusId);
}

export const isDone = (schema: WithStatusConfig, statusId: string) =>
	categoryOf(schema, statusId) === "done";

export const isActive = (schema: WithStatusConfig, statusId: string) =>
	categoryOf(schema, statusId) === "active";

export const isWaiting = (schema: WithStatusConfig, statusId: string) =>
	categoryOf(schema, statusId) === "waiting";

const BUILT_IN_STATUS_FOR = {
	open: "not-started",
	active: "in-progress",
	waiting: "blocked",
	done: "completed",
} as const satisfies Record<StatusCategory, string>;

/**
 * The status to use for a category: the first statusConfig entry in it, else
 * the built-in status of that category.
 */
export function defaultStatusFor(
	schema: WithStatusConfig,
	category: StatusCategory,
): string {
	const entry = schema.statusConfig?.find(
		(e) => categoryOf(schema, e.id) === category,
	);
	return entry?.id ?? BUILT_IN_STATUS_FOR[category];
}

/**
 * Category names an agent may send for a status (the MCP tools and the Event
 * API): each maps to the roadmap's default status of that category, only when
 * that status is declared; a category name the roadmap declares as an id
 * stays that id.
 */
export function statusAliasesOf(
	schema: WithStatusConfig,
): Record<string, string> {
	const aliases: Record<string, string> = {};
	for (const category of STATUS_CATEGORIES) {
		const status = defaultStatusFor(schema, category);
		if (!isDeclaredStatus(schema, category) && isDeclaredStatus(schema, status))
			aliases[category] = status;
	}
	return aliases;
}

/**
 * What to send instead of an unknown status: the ids, and the category names
 * only when this roadmap takes one (statusAliasesOf).
 */
export function unknownStatusHint(
	ids: string,
	schema: WithStatusConfig,
): string {
	const categories = Object.keys(statusAliasesOf(schema));
	const names =
		categories.length > 0
			? `, or a category name: ${categories.join(", ")}`
			: "";
	return `Use one of: ${ids}${names}.`;
}
