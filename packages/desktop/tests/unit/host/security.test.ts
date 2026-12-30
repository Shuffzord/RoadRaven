// Access rules of the browser-mode host (src/host/security.ts): the Host
// check that defeats DNS rebinding, the Origin check on WebSocket handshakes,
// the /rpc token and the static file resolver.
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	hostRules,
	isAllowedHost,
	isAllowedOrigin,
	loadOrCreateToken,
	resolveStaticPath,
	tokensEqual,
} from "../../../src/host/security";

describe("isAllowedHost", () => {
	const rules = hostRules(47921);

	it.each([
		"127.0.0.1:47921",
		"localhost:47921",
		"[::1]:47921",
		"LOCALHOST:47921",
	])("accepts the loopback name %s", (host) => {
		expect(isAllowedHost(host, rules)).toBe(true);
	});

	it.each([
		["a rebinding attacker's own name", "evil.example:47921"],
		["a loopback name on another port", "127.0.0.1:8080"],
		["a loopback name without the port", "127.0.0.1"],
		["a name that only starts like ours", "127.0.0.1:47921.evil.example"],
		["an empty header", ""],
		["a missing header", null],
	])("rejects %s", (_label, host) => {
		expect(isAllowedHost(host, rules)).toBe(false);
	});

	it("accepts the hosts of ROADRAVEN_ALLOWED_HOSTS, trimmed and case-insensitive", () => {
		const extra = hostRules(
			47921,
			" Box-47921.app.github.dev , dev.local:8443,",
		);
		expect(isAllowedHost("box-47921.app.github.dev", extra)).toBe(true);
		expect(isAllowedHost("dev.local:8443", extra)).toBe(true);
		expect(isAllowedHost("dev.local", extra)).toBe(false);
		expect(isAllowedHost("", extra)).toBe(false);
	});
});

describe("isAllowedOrigin", () => {
	const rules = hostRules(47921, "box-47921.app.github.dev");

	it("lets a request without an Origin through (not a web page)", () => {
		expect(isAllowedOrigin(null, rules)).toBe(true);
		expect(isAllowedOrigin(undefined, rules)).toBe(true);
	});

	it.each([
		"http://127.0.0.1:47921",
		"http://localhost:47921",
		"http://[::1]:47921",
		"http://box-47921.app.github.dev",
		// A forwarder that terminates TLS.
		"https://box-47921.app.github.dev",
	])("accepts the host's own page %s", (origin) => {
		expect(isAllowedOrigin(origin, rules)).toBe(true);
	});

	it.each([
		["another site", "https://evil.example"],
		["another local port", "http://localhost:5173"],
		["loopback over https (nothing serves that)", "https://127.0.0.1:47921"],
		["an opaque origin", "null"],
		["an empty header", ""],
		["a file page", "file://"],
		["our host as a prefix", "http://127.0.0.1:47921.evil.example"],
	])("rejects %s", (_label, origin) => {
		expect(isAllowedOrigin(origin, rules)).toBe(false);
	});
});

describe("tokensEqual", () => {
	const token = "a".repeat(64);

	it("accepts the exact token only", () => {
		expect(tokensEqual(token, token)).toBe(true);
		expect(tokensEqual(`${"a".repeat(63)}b`, token)).toBe(false);
		expect(tokensEqual("a".repeat(63), token)).toBe(false);
		expect(tokensEqual(`${token}a`, token)).toBe(false);
	});

	it("rejects a missing or empty token", () => {
		expect(tokensEqual(null, token)).toBe(false);
		expect(tokensEqual(undefined, token)).toBe(false);
		expect(tokensEqual("", token)).toBe(false);
	});
});

describe("resolveStaticPath", () => {
	const webDir = resolve("/srv/web");

	it("maps / to index.html and a path to the file under webDir", () => {
		expect(resolveStaticPath(webDir, "/")).toBe(join(webDir, "index.html"));
		expect(resolveStaticPath(webDir, "/assets/app-1a2b.js")).toBe(
			join(webDir, "assets", "app-1a2b.js"),
		);
		expect(resolveStaticPath(webDir, "/a%20b.css")).toBe(
			join(webDir, "a b.css"),
		);
	});

	it.each([
		["dot segments", "/../secret.txt"],
		["encoded dot segments", "/%2e%2e/secret.txt"],
		["an encoded slash", "/..%2fsecret.txt"],
		["nested dot segments", "/assets/../../secret.txt"],
		["a backslash", "/..\\secret.txt"],
		["an encoded backslash", "/..%5csecret.txt"],
		["a NUL byte", "/index.html%00.png"],
		["a malformed escape", "/%E0%A4%A"],
		["a path that is not absolute", "index.html"],
		["a sibling directory that shares the prefix", "/../web-evil/x.js"],
	])("refuses %s", (_label, pathname) => {
		expect(resolveStaticPath(webDir, pathname)).toBeNull();
	});
});

describe("loadOrCreateToken", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "rr-token-"));
	});
	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	it("creates a 32-byte hex token in an owner-only file", () => {
		const token = loadOrCreateToken(join(dir, "RoadRaven"));
		expect(token).toMatch(/^[0-9a-f]{64}$/);
		const path = join(dir, "RoadRaven", "browser-token");
		expect(readFileSync(path, "utf-8")).toBe(token);
		// Windows has no POSIX mode bits to check.
		if (process.platform !== "win32") {
			expect(statSync(path).mode & 0o777).toBe(0o600);
		}
	});

	it("reuses the stored token, so an open tab reconnects after a restart", () => {
		const first = loadOrCreateToken(dir);
		expect(loadOrCreateToken(dir)).toBe(first);
	});

	it("replaces a file that does not hold a token", () => {
		writeFileSync(join(dir, "browser-token"), "not a token", { mode: 0o644 });
		const token = loadOrCreateToken(dir);
		expect(token).toMatch(/^[0-9a-f]{64}$/);
		expect(readFileSync(join(dir, "browser-token"), "utf-8")).toBe(token);
		if (process.platform !== "win32") {
			expect(statSync(join(dir, "browser-token")).mode & 0o777).toBe(0o600);
		}
	});
});
