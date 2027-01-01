// The card's proof line, for every state of a check on an open and a done node.
import { describe, expect, it } from "vitest";
import type { CheckStateName } from "../../../../../shared/checks";
import { type ProofText, proofText } from "../../../src/mainview/lib/proofText";

const COMMIT = "abcdef0123456789abcdef0123456789abcdef01";
const NO_PROOF: ProofText = { text: "⚠ Done without proof", tone: "bad" };

// A record, so a new state without a line here fails the type check.
const LINES: Record<CheckStateName, { open: ProofText; done: ProofText }> = {
	passed: {
		open: { text: "✓ Check passed at abcdef0", tone: "good" },
		done: { text: "✓ Proven at abcdef0", tone: "good" },
	},
	accepted: {
		open: { text: "Accepted by you", tone: "plain" },
		done: { text: "Accepted by you", tone: "plain" },
	},
	stale: {
		open: { text: "Check is due again", tone: "plain" },
		done: { text: "⚠ Proof is old (abcdef0)", tone: "bad" },
	},
	failed: {
		open: { text: "✕ Check failed", tone: "bad" },
		done: { text: "⚠ Done, but its check fails", tone: "bad" },
	},
	running: {
		open: { text: "Checking…", tone: "plain" },
		done: { text: "Checking…", tone: "plain" },
	},
	"not-run": {
		open: { text: "Check not run", tone: "plain" },
		done: NO_PROOF,
	},
	"needs-approval": {
		open: { text: "⚠ Check needs your OK", tone: "bad" },
		done: NO_PROOF,
	},
	unavailable: {
		open: { text: "⚠ Check cannot run", tone: "bad" },
		done: NO_PROOF,
	},
};

describe("proofText", () => {
	it.each(
		Object.entries(LINES) as [CheckStateName, (typeof LINES)[CheckStateName]][],
	)("%s, open and done", (state, { open, done }) => {
		const check = { nodeId: "n", state, commit: COMMIT };
		expect(proofText(check, false)).toEqual(open);
		expect(proofText(check, true)).toEqual(done);
	});
});
