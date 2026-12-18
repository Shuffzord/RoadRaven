// On Windows a rename onto an existing file fails with EPERM for a few ms
// while antivirus or the indexer holds it. Under full-suite load that made
// logging.test.ts ("overwrites an older .1") and mcpInstaller.test.ts
// ("refreshInstalledMcpServer overwrites a stale wizard copy") fail now and then.

import { describe, expect, it, vi } from "vitest";
import { renameWithRetry } from "../../../src/bun/renameSync";

function errnoError(code: string): NodeJS.ErrnoException {
	return Object.assign(new Error(`${code}: rename`), { code });
}

describe("renameWithRetry", () => {
	it("retries a rename Windows refuses while the target is briefly locked (EPERM)", () => {
		const rename = vi
			.fn<(from: string, to: string) => void>()
			.mockImplementationOnce(() => {
				throw errnoError("EPERM");
			})
			.mockImplementationOnce(() => {
				throw errnoError("EPERM");
			})
			.mockImplementation(() => undefined);

		expect(() => renameWithRetry("a.tmp", "a", rename)).not.toThrow();
		expect(rename).toHaveBeenCalledTimes(3);
	});

	it("throws the EPERM once the lock outlasts every retry", () => {
		const rename = vi.fn<(from: string, to: string) => void>(() => {
			throw errnoError("EPERM");
		});

		expect(() => renameWithRetry("a.tmp", "a", rename)).toThrow("EPERM");
		expect(rename).toHaveBeenCalledTimes(4);
	});

	it("does not retry any other error", () => {
		const rename = vi.fn<(from: string, to: string) => void>(() => {
			throw errnoError("ENOENT");
		});

		expect(() => renameWithRetry("a.tmp", "a", rename)).toThrow("ENOENT");
		expect(rename).toHaveBeenCalledTimes(1);
	});
});
