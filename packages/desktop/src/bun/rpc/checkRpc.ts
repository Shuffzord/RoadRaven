import { homedir } from "node:os";
import type { NodeCheck } from "../../../../../packages/core/src/check";
import {
	type CheckRpc,
	type CheckState,
	commandText,
	shownArg,
} from "../../../../../shared/checks";
import { saveFolder } from "../checks/checkStore";
import { CheckEngine } from "../checks/engine";
import { getSidecarPath } from "../eventServer";
import { bunLogger } from "../logging";
import {
	canPickFolders,
	confirmDialog,
	openFileDialog,
} from "../platform/dialogs";
import { getOwnership } from "../refMap";
import { getCachedMainPath } from "../saveFile";

type CheckRpcHandlers = {
	[K in keyof CheckRpc]: (
		params: CheckRpc[K]["params"],
	) => Promise<CheckRpc[K]["response"]>;
};

/** More would not fit in the window, and nothing unseen may be allowed. */
const COMMANDS_PER_WINDOW = 5;

/** The roadmap's own files: saving the plan is not a change of the project. */
function roadmapFiles(): string[] {
	const main = getCachedMainPath();
	const files = [...new Set(getOwnership().values())];
	return main ? [...files, main, getSidecarPath(main)] : files;
}

function windowsOf(checks: NodeCheck[]): NodeCheck[][] {
	const commands = checks.filter((check) => check.run);
	const pages: NodeCheck[][] = [];
	for (let i = 0; i < commands.length; i += COMMANDS_PER_WINDOW)
		pages.push(commands.slice(i, i + COMMANDS_PER_WINDOW));
	// Checks without a command still need the project allowed.
	return pages.length > 0 ? pages : [checks];
}

function confirmChecks(folder: string, checks: NodeCheck[]): Promise<boolean> {
	const commands = checks.filter((check) => check.run).map(commandText);
	const place = `Project: ${shownArg(folder)}`;
	const asked =
		commands.length > 0
			? {
					message: "Allow RoadRaven to run this for node checks?",
					detail: `${commands.join("\n\n")}\n\n${place}\n\nIt runs with your permissions whenever a check is due, also when an agent asks for it. What it does is up to the project's own scripts.`,
				}
			: {
					message: "Allow RoadRaven to check this project's git history?",
					detail: `${place}\n\nIt reads commits and changed files. No command is allowed by this.`,
				};
	return confirmDialog({
		title: "RoadRaven",
		...asked,
		yes: "Allow",
		no: "Don't Allow",
	});
}

const offered = (states: CheckState[]): CheckState[] =>
	canPickFolders
		? states
		: states.map((state) => ({ ...state, needsFolder: false }));

export function createCheckRpcHandlers(
	engine: CheckEngine = new CheckEngine(roadmapFiles),
): CheckRpcHandlers {
	// One window at a time: a second request must not swap the text under a click.
	let asking = false;
	return {
		getCheckStates: async (request) => offered(await engine.states(request)),
		runChecks: async ({ waitMs, again, ...request }) =>
			offered(await engine.run(request, waitMs, again)),
		approveChecks: async (request) => {
			if (asking) return { approved: false };
			asking = true;
			try {
				const pending = await engine.pending(request);
				if (!pending) return { approved: false };
				for (const page of windowsOf(pending.checks)) {
					if (!(await confirmChecks(pending.folder, page)))
						return { approved: false };
					engine.allow(pending.project, page);
					bunLogger.info`Allowed ${page.length} check(s) in ${pending.folder}`;
				}
				return { approved: true };
			} finally {
				asking = false;
			}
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
