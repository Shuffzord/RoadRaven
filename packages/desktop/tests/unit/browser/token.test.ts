// Browser mode: the tab's key to the host.
import { describe, expect, it, vi } from "vitest";
import {
	rpcUrl,
	type TokenWindow,
	takeToken,
} from "../../../src/mainview/browser/token";

const KEY = "roadraven.browserToken";

function fakeWindow(
	href: string,
	stored: string | null = null,
	broken = false,
) {
	const store = new Map<string, string>(stored ? [[KEY, stored]] : []);
	const replaceState = vi.fn();
	const win: TokenWindow = {
		location: { href },
		history: { state: { kept: true }, replaceState },
		localStorage: {
			getItem: (key) => {
				if (broken) throw new Error("storage is off");
				return store.get(key) ?? null;
			},
			setItem: (key, value) => {
				if (broken) throw new Error("storage is off");
				store.set(key, value);
			},
		},
	};
	return { win, store, replaceState };
}

describe("takeToken", () => {
	it("takes the token from the link, remembers it and removes it from the address", () => {
		const { win, store, replaceState } = fakeWindow(
			"http://127.0.0.1:4100/?t=abc123&view=x#node",
		);
		expect(takeToken(win)).toBe("abc123");
		expect(store.get(KEY)).toBe("abc123");
		expect(replaceState).toHaveBeenCalledWith(
			{ kept: true },
			"",
			"/?view=x#node",
		);
	});

	it("uses the remembered token when the address has none", () => {
		const { win, replaceState } = fakeWindow("http://127.0.0.1:4100/", "saved");
		expect(takeToken(win)).toBe("saved");
		expect(replaceState).not.toHaveBeenCalled();
	});

	it("prefers the link's token over a remembered one", () => {
		const { win, store } = fakeWindow("http://127.0.0.1:4100/?t=new", "old");
		expect(takeToken(win)).toBe("new");
		expect(store.get(KEY)).toBe("new");
	});

	it("is null with no token anywhere", () => {
		expect(takeToken(fakeWindow("http://127.0.0.1:4100/").win)).toBeNull();
		expect(takeToken(fakeWindow("http://127.0.0.1:4100/?t=").win)).toBeNull();
	});

	it("leaves the token in the address when it cannot be remembered", () => {
		const { win, replaceState } = fakeWindow(
			"http://127.0.0.1:4100/?t=abc",
			null,
			true,
		);
		expect(takeToken(win)).toBe("abc");
		expect(replaceState).not.toHaveBeenCalled();
	});

	it("is null when storage throws and the address has no token", () => {
		expect(
			takeToken(fakeWindow("http://127.0.0.1:4100/", null, true).win),
		).toBeNull();
	});
});

describe("rpcUrl", () => {
	it("points at /rpc on the page's host with the token", () => {
		expect(rpcUrl("http://127.0.0.1:4100/?x=1#h", "abc")).toBe(
			"ws://127.0.0.1:4100/rpc?t=abc",
		);
	});

	it("uses wss behind https and escapes the token", () => {
		expect(rpcUrl("https://example.test/app/", "a b&c")).toBe(
			"wss://example.test/rpc?t=a+b%26c",
		);
	});
});
