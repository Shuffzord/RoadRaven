import { homedir } from "node:os";
import type { NodeCheck } from "../../../../../packages/core/src/check";
import {
	type ApprovalQuestion,
	type CheckRpc,
	type CheckState,
	commandText,
	shownArg,
} from "../../../../../shared/checks";
import { saveFolder } from "../checks/checkStore";
import { CheckEngine } from "../checks/engine";
import { getSidecarPath } from "../eventServer";
import { bunLogger } from "../logging";
import { canPickFolders, openFileDialog } from "../platform/dialogs";
import { getOwnership } from "../refMap";
import { getCachedMainPath } from "../saveFile";

type CheckRpcHandlers = {
	[K in keyof CheckRpc]: (
		params: CheckRpc[K]["params"],
	) => Promise<CheckRpc[K]["response"]>;
};

/** More would not be read, and nothing unread may be allowed. */
const COMMANDS_PER_QUESTION = 5;
/** Questions nobody answered are forgotten, oldest first. */
const MOST_OPEN = 20;

/** The roadmap's own files: saving the plan is not a change of the project. */
function roadmapFiles(): string[] {
	const main = getCachedMainPath();
	const files = [...new Set(getOwnership().values())];
	return main ? [...files, main, getSidecarPath(main)] : files;
}

/** The checks of each question to ask. */
function pagesOf(checks: NodeCheck[]): NodeCheck[][] {
	const commands = checks.filter((check) => check.run);
	const pages: NodeCheck[][] = [];
	for (let i = 0; i < commands.length; i += COMMANDS_PER_QUESTION)
		pages.push(commands.slice(i, i + COMMANDS_PER_QUESTION));
	// Checks without a command still need the project allowed.
	return pages.length > 0 ? pages : [checks];
}

function questionFor(folder: string, checks: NodeCheck[]): ApprovalQuestion {
	const commands = checks.filter((check) => check.run).map(commandText);
	return {
		id: crypto.randomUUID(),
		commands,
		folder: shownArg(folder),
		...(commands.length > 0
			? {
					message: "Allow RoadRaven to run this for node checks?",
					note: "It runs with your permissions whenever a check is due, also when an agent asks for it. What it does is up to the project's own scripts.",
				}
			: {
					message: "Allow RoadRaven to check this project's git history?",
					note: "It reads commits and changed files. No command is allowed by this.",
				}),
	};
}

const offered = (states: CheckState[]): CheckState[] =>
	canPickFolders
		? states
		: states.map((state) => ({ ...state, needsFolder: false }));

export function createCheckRpcHandlers(
	engine: CheckEngine = new CheckEngine(roadmapFiles),
): CheckRpcHandlers {
	/** What a yes would allow, by question. Only what was asked is ever stored. */
	const asked = new Map<string, { project: string; checks: NodeCheck[] }>();
	return {
		getCheckStates: async (request) => offered(await engine.states(request)),
		runChecks: async ({ waitMs, again, ...request }) =>
			offered(await engine.run(request, waitMs, again)),
		askApproval: async (request) => {
			const pending = await engine.pending(request);
			if (!pending || pending.checks.length === 0) return [];
			return pagesOf(pending.checks).map((checks) => {
				const question = questionFor(pending.folder, checks);
				asked.set(question.id, { project: pending.project, checks });
				if (asked.size > MOST_OPEN)
					asked.delete(asked.keys().next().value as string);
				return question;
			});
		},
		allowChecks: async ({ id }) => {
			const answered = asked.get(id);
			if (!answered) return { ok: false };
			asked.delete(id);
			engine.allow(answered.project, answered.checks);
			bunLogger.info`Allowed ${answered.checks.length} check(s) in ${answered.project}`;
			return { ok: true };
		},
		acceptUnproven: async (request) => ({ ok: await engine.accept(request) }),
		pickCheckFolder: async ({ filePath }) => {
			const [folder] = await openFileDialog({
				startingFolder: homedir(),
				canChooseFiles: false,
				canChooseDirectory: true,
				allowsMultipleSelection: false,
			});
			if (!folder) return { folder: null };
			saveFolder(filePath, folder);
			return { folder };
		},
		currentCommit: async ({ filePath, branch }) => ({
			commit: await engine.currentCommit(filePath, branch),
		}),
	};
}
