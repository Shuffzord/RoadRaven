// resolveEventPort: the one port precedence of the desktop app
// (src/bun/index.ts) and the browser-mode host (src/host/index.ts).
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PORT, resolveEventPort } from "../../../src/bun/eventServer";

function resolve(envRaw: string | undefined, settingsPort?: number | null) {
	const warn = vi.fn();
	const readSettings = vi.fn(() => settingsPort);
	const result = resolveEventPort(envRaw, readSettings, {
		warn,
	} as unknown as Parameters<typeof resolveEventPort>[2]);
	return { result, warn, readSettings };
}

describe("resolveEventPort", () => {
	it("takes the environment's port first, without reading the settings", () => {
		const { result, warn, readSettings } = resolve("5000", 6000);
		expect(result).toEqual({ port: 5000, isUserSpecified: true });
		expect(readSettings).not.toHaveBeenCalled();
		expect(warn).not.toHaveBeenCalled();
	});

	it("takes the settings' port when the environment gives none", () => {
		for (const envRaw of [undefined, ""]) {
			const { result, warn } = resolve(envRaw, 6000);
			expect(result).toEqual({ port: 6000, isUserSpecified: true });
			expect(warn).not.toHaveBeenCalled();
		}
	});

	it("falls back to the default port, which is not user-specified", () => {
		for (const settingsPort of [undefined, null]) {
			expect(resolve(undefined, settingsPort).result).toEqual({
				port: DEFAULT_PORT,
				isUserSpecified: false,
			});
		}
	});

	it("ignores an environment value that is not a number, with a warning", () => {
		const fromSettings = resolve("abc", 6000);
		expect(fromSettings.result).toEqual({ port: 6000, isUserSpecified: true });
		expect(fromSettings.warn).toHaveBeenCalledTimes(1);
		// A tagged template: the strings, then the value.
		expect(fromSettings.warn.mock.calls[0][0].join("<>")).toBe(
			'ROADRAVEN_EVENT_PORT="<>" is not a number; ignoring',
		);
		expect(fromSettings.warn.mock.calls[0][1]).toBe("abc");

		const fromDefault = resolve("abc");
		expect(fromDefault.result).toEqual({
			port: DEFAULT_PORT,
			isUserSpecified: false,
		});
		expect(fromDefault.warn).toHaveBeenCalledTimes(1);
	});

	it("keeps port 0 from either source as a port", () => {
		expect(resolve("0", 6000).result).toEqual({
			port: 0,
			isUserSpecified: true,
		});
		expect(resolve(undefined, 0).result).toEqual({
			port: 0,
			isUserSpecified: true,
		});
	});
});
