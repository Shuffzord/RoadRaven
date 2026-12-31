// Browser mode: whether the tab has anything of its own for the host to save.
import { describe, expect, it } from "vitest";
import { createSaveLedger } from "../../../src/mainview/browser/saveLedger";

describe("save ledger", () => {
	it("is settled until an edit is sent, and again once a save covered it", () => {
		const ledger = createSaveLedger();
		expect(ledger.settled()).toBe(true);
		ledger.sent();
		expect(ledger.settled()).toBe(false);
		ledger.confirm(ledger.mark());
		expect(ledger.settled()).toBe(true);
	});

	it("stays unsettled for an edit sent while the save was under way", () => {
		const ledger = createSaveLedger();
		ledger.sent();
		const covered = ledger.mark();
		ledger.sent();
		ledger.confirm(covered);
		expect(ledger.settled()).toBe(false);
	});

	it("is unsettled by the user's request until a save takes it", () => {
		const ledger = createSaveLedger();
		ledger.requested();
		expect(ledger.settled()).toBe(false);
		ledger.takeRequest();
		expect(ledger.settled()).toBe(true);
	});
});
