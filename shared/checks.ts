// Node checks (docs/node-proof.md): what the two processes tell each other.
import type { NodeCheck } from "../packages/core/src/check.ts";

/** A node with a check, as the renderer describes it to the main process. */
export interface CheckTarget {
	nodeId: string;
	check: NodeCheck;
	/** From the node's git link. */
	branch?: string;
	repo?: string;
	pr?: number;
	/** The node is in a status of the done category now. */
	done: boolean;
}

export type CheckStateName =
	/** Passed for the current commit. */
	| "passed"
	/** You marked the node done without a passing check. */
	| "accepted"
	/** Passed, but the project has changed since. */
	| "stale"
	| "failed"
	| "running"
	| "not-run"
	/** You have not allowed its command, or this project, yet. */
	| "needs-approval"
	/** Cannot be run here; `reason` says why. */
	| "unavailable";

export interface CheckState {
	nodeId: string;
	state: CheckStateName;
	reason?: string;
	/** The commit the result belongs to. */
	commit?: string;
	at?: string;
	exitCode?: number;
	/** The end of the command's output. */
	output?: string;
	/** Picking the project folder would help: the roadmap is not in one. */
	needsFolder?: boolean;
	/** It failed because these protected files (files.unchanged) changed. */
	changedFiles?: string[];
	/** The commit they are compared with. */
	changedSince?: string;
	/** How many runs it took at this commit, when more than one. */
	tries?: number;
}

export interface CheckRequest {
	/** The open roadmap; null while untitled. */
	filePath: string | null;
	targets: CheckTarget[];
	/**
	 * Only to show on the cards. Otherwise the answer is about being done now, so
	 * a pass counts for nothing while the working tree is not as committed.
	 */
	forCard?: boolean;
}

/** Written by the main process, which keeps what a yes would allow. */
export interface ApprovalQuestion {
	id: string;
	message: string;
	/** The commands, as they would run; empty when only git is read. */
	commands: string[];
	folder: string;
	note: string;
}

/** The renderer's requests to the main process about checks. */
export type CheckRpc = {
	getCheckStates: { params: CheckRequest; response: CheckState[] };
	/**
	 * Runs the checks that need it; answers when they end or after `waitMs`.
	 * `again` also runs those that failed at this commit.
	 */
	runChecks: {
		params: CheckRequest & { waitMs: number; again?: boolean };
		response: CheckState[];
	};
	/** What to ask the user before the targets' commands may run. */
	askApproval: { params: CheckRequest; response: ApprovalQuestion[] };
	/** The user said yes to one of those questions, by its one-time id. */
	allowChecks: { params: { id: string }; response: { ok: boolean } };
	/** Records that the user marked the targets done without a passing check. */
	acceptUnproven: { params: CheckRequest; response: { ok: boolean } };
	/** Pops the folder picker for a roadmap kept outside its project. */
	pickCheckFolder: {
		params: { filePath: string };
		response: { folder: string | null };
	};
	/** The commit the target's folder is at, for `check.base`. */
	currentCommit: {
		params: { filePath: string | null; branch?: string };
		response: { commit: string | null };
	};
};

const PLAIN = /^[\w./:=@%+,-]+$/;

/** One argument or path as shown: quoted when needed, non-ASCII escaped. */
export function shownArg(arg: string): string {
	if (PLAIN.test(arg)) return arg;
	return JSON.stringify(arg).replace(
		/[^\x20-\x7e]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
	);
}

/** A check's command as a person reads it; never parsed back. */
export function commandText(check: NodeCheck): string {
	const command = (check.run ?? []).map(shownArg).join(" ");
	return check.cwd ? `${command}   (in ${shownArg(check.cwd)})` : command;
}
