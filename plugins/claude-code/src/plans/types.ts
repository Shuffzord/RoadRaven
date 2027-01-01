/** What a reader gets and returns. Readers never touch the disk. */

export type Category = "open" | "active" | "waiting" | "done";

/** A status as the planning tool names it. `id` may not contain "|" or ",". */
export interface PlanStatus {
	id: string;
	label: string;
	category: Category;
}

export interface PlanNode {
	title: string;
	/** A PlanStatus id from the same result. */
	status: string;
	/** "milestone" | "phase" | "plan" | "gate" | "step"; never "task" (the validator demands estimates on those). */
	type?: string;
	notes?: string;
	/** An id the source file gives that never changes meaning (Task Master id, Backlog.md id). */
	stableKey?: string;
	/** A number that may be renumbered or repeated (spec-kit T001, "Task 2"): a hint only. */
	key?: string;
	/** The file to edit to change this node; children without one inherit it. */
	source?: string;
	children?: PlanNode[];
}

export interface PlanFile {
	/** Repo-relative, "/" separators. */
	path: string;
	text: string;
}

export interface PlanProblem {
	path: string;
	message: string;
	/** Worth saying, but the file was still read. */
	notice?: boolean;
}

export interface PlanResult {
	nodes: PlanNode[];
	statuses: PlanStatus[];
	/** Files that could not be read. A file that is merely empty is not a problem. */
	problems: PlanProblem[];
}

/** The last readable text of each plan file, by path. */
export interface TextMemory {
	get(path: string): string | undefined;
	has(path: string): boolean;
	set(path: string, text: string): unknown;
}

export interface PlanReader {
	/** Short id, e.g. "spec-kit". */
	format: string;
	/** Title of this format's group in the tree. */
	label: string;
	/** Is this repo-relative path one of this format's plan files (or a file it needs for status)? */
	matches(path: string): boolean;
	/**
	 * Paths among all the plan files found that are this format's too, which
	 * their names do not tell and only the files' text can.
	 */
	claims?(files: PlanFile[], root?: string): string[];
	/**
	 * Its files of one repo, sorted by path. `root` is the folder the paths are
	 * in, when the caller knows it. Must not throw on any content.
	 */
	read(files: PlanFile[], root?: string): PlanResult;
}
