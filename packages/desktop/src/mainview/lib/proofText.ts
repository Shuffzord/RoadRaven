import type { CheckState, CheckStateName } from "../../../../../shared/checks";

import type { BareDone } from "../store/proofStore";

type Tone = "good" | "bad" | "plain";
export interface ProofText {
	text: string;
	tone: Tone;
}

/** On a card whose protected tests an orchestrator let stand as changed. */
export const TESTS_CORRECTED = "Tests corrected by an agent";

const short = (commit = "") => commit.slice(0, 7);

const WHILE_OPEN: Record<CheckStateName, (s: CheckState) => ProofText> = {
	passed: (s) => ({
		text: `✓ Check passed at ${short(s.commit)}`,
		tone: "good",
	}),
	accepted: () => ({ text: "Accepted by you", tone: "plain" }),
	stale: () => ({ text: "Check is due again", tone: "plain" }),
	failed: () => ({ text: "✕ Check failed", tone: "bad" }),
	running: () => ({ text: "Checking…", tone: "plain" }),
	"not-run": () => ({ text: "Check not run", tone: "plain" }),
	"needs-approval": () => ({ text: "⚠ Check needs your OK", tone: "bad" }),
	unavailable: () => ({ text: "⚠ Check cannot run", tone: "bad" }),
};

const NO_PROOF: ProofText = { text: "⚠ Done without proof", tone: "bad" };

/** The line of a done node without a check of its own. */
export const BARE_DONE: Record<BareDone, ProofText> = {
	unchecked: { text: "Done, not checked", tone: "plain" },
	unproven: NO_PROOF,
};

/** What a done node says differently: an unproven done is a warning. */
const WHEN_DONE: Partial<typeof WHILE_OPEN> = {
	passed: (s) => ({ text: `✓ Proven at ${short(s.commit)}`, tone: "good" }),
	stale: (s) => ({ text: `⚠ Proof is old (${short(s.commit)})`, tone: "bad" }),
	failed: () => ({ text: "⚠ Done, but its check fails", tone: "bad" }),
	"not-run": () => NO_PROOF,
	"needs-approval": () => NO_PROOF,
	unavailable: () => NO_PROOF,
};

/** What the sender of a shared roadmap had, on the page that shows it. */
export function recordedText({ state, commit }: CheckState): ProofText {
	const at = commit ? ` at commit ${short(commit)}` : "";
	const by = "as recorded by the sender";
	switch (state) {
		case "passed":
			return { text: `✓ Passed${at}, ${by}`, tone: "good" };
		case "stale":
			return { text: `Passed${at}, then changed, ${by}`, tone: "plain" };
		case "failed":
			return { text: `✕ Failed${at}, ${by}`, tone: "bad" };
		case "accepted":
			return {
				text: "Accepted by the sender without a passing check",
				tone: "plain",
			};
		default:
			return { text: "No result recorded", tone: "plain" };
	}
}

/** The card's proof line for a check's state. */
export function proofText(state: CheckState, done: boolean): ProofText {
	const say = (done && WHEN_DONE[state.state]) || WHILE_OPEN[state.state];
	return say(state);
}
