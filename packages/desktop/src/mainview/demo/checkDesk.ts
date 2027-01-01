import type { CheckRpc, CheckState } from "../../../../../shared/checks";
import { answerChecksWith } from "../lib/checks";

const COMMITS = ["4be1c0d", "9f3a2c1"] as const;

/**
 * Plays the app's main process for the one check in the script: nothing runs
 * on this page. Its first run fails and its second passes, at the commit the
 * agent made in between. What an agent may then do is up to the real gate.
 */
export function openCheckDesk(): void {
	let runs = 0;
	const states = async ({
		targets,
	}: CheckRpc["getCheckStates"]["params"]): Promise<CheckState[]> =>
		targets.map(({ nodeId }) => {
			if (runs === 0) return { nodeId, state: "not-run" };
			if (runs === 1)
				return {
					nodeId,
					state: "failed",
					reason: "the command ended with exit code 101",
					commit: COMMITS[0],
				};
			return { nodeId, state: "passed", commit: COMMITS[1] };
		});
	answerChecksWith({
		getCheckStates: states,
		runChecks: (params) => {
			// The side panel's button runs a check "again": it must not get ahead
			// of the story.
			if (!params.again) runs++;
			return states(params);
		},
		currentCommit: async () => ({ commit: COMMITS[runs > 0 ? 1 : 0] }),
	});
}
