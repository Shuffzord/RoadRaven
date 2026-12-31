import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimSingleInstance } from "../../../src/bun/singleInstance";

// Unix sockets; on Windows the function does nothing.
describe.skipIf(process.platform === "win32")("claimSingleInstance", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "rr-one-"));
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("lets the first start run and sends a second one to it", async () => {
		const show = vi.fn();
		expect(await claimSingleInstance("stable", show, dir)).toBe(true);
		expect(await claimSingleInstance("stable", vi.fn(), dir)).toBe(false);
		await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
	});

	it("keeps channels apart", async () => {
		await claimSingleInstance("stable", vi.fn(), dir);
		expect(await claimSingleInstance("dev", vi.fn(), dir)).toBe(true);
	});

	it("replaces what a crashed app left behind", async () => {
		writeFileSync(join(dir, "app-stable.sock"), "");
		expect(await claimSingleInstance("stable", vi.fn(), dir)).toBe(true);
		expect(await claimSingleInstance("stable", vi.fn(), dir)).toBe(false);
	});

	it("still starts when it cannot listen", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const tooLong = join(dir, "x".repeat(200));
		expect(await claimSingleInstance("stable", vi.fn(), tooLong)).toBe(true);
		expect(existsSync(join(tooLong, "app-stable.sock"))).toBe(false);
		warn.mockRestore();
	});
});
