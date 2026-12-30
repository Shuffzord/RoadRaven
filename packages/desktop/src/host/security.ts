// Access rules of the browser-mode host's HTTP server. The server binds
// 127.0.0.1 only, but a web page the user has open in the same browser can
// still reach a loopback port, so being local is not enough:
//
//   - Host header: a page on evil.example that re-points its DNS name at
//     127.0.0.1 (DNS rebinding) becomes same-origin with the host in the
//     browser's eyes, and can then read responses. Its requests still carry
//     `Host: evil.example`, so every request must name a host we serve.
//   - Origin header: browsers send it on every WebSocket handshake and do
//     not apply the same-origin policy to WebSockets. Any handshake that
//     carries one must come from a page this host served.
//   - Token: the document channel (/rpc) also needs the secret in the URL
//     the agent printed, so another local page cannot edit the roadmap.
//
// Everything here is a pure function (the token file aside) so the rules
// are unit-tested without a server.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";

const TOKEN_FILENAME = "browser-token";
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export interface HostRules {
	/** Loopback names of this server, each with its port. */
	loopback: ReadonlySet<string>;
	/** Hosts the operator added (ROADRAVEN_ALLOWED_HOSTS), e.g. a port forwarder. */
	extra: ReadonlySet<string>;
}

/**
 * The Host header values this server answers to. `allowedHostsEnv` is the
 * raw ROADRAVEN_ALLOWED_HOSTS value: comma-separated Host values, exactly as
 * a browser would send them (`name` or `name:port`).
 */
export function hostRules(port: number, allowedHostsEnv?: string): HostRules {
	const extra = (allowedHostsEnv ?? "")
		.split(",")
		.map((h) => h.trim().toLowerCase())
		.filter((h) => h !== "");
	return {
		loopback: new Set([
			`127.0.0.1:${port}`,
			`localhost:${port}`,
			`[::1]:${port}`,
		]),
		extra: new Set(extra),
	};
}

export function isAllowedHost(
	hostHeader: string | null | undefined,
	rules: HostRules,
): boolean {
	if (!hostHeader) return false;
	const host = hostHeader.trim().toLowerCase();
	return rules.loopback.has(host) || rules.extra.has(host);
}

/**
 * A request without an Origin header is not from a web page (the MCP server,
 * curl) and passes. One with it must be a page of this host: `http://` plus
 * a loopback name, or `http(s)://` plus an operator-added host — those sit
 * behind a forwarder that may terminate TLS.
 */
export function isAllowedOrigin(
	originHeader: string | null | undefined,
	rules: HostRules,
): boolean {
	if (originHeader === null || originHeader === undefined) return true;
	const origin = originHeader.trim().toLowerCase();
	if (origin.startsWith("http://")) {
		const host = origin.slice("http://".length);
		return rules.loopback.has(host) || rules.extra.has(host);
	}
	if (origin.startsWith("https://")) {
		return rules.extra.has(origin.slice("https://".length));
	}
	return false;
}

/** Constant-time comparison; hashing first makes the lengths equal. */
export function tokensEqual(
	presented: string | null | undefined,
	expected: string,
): boolean {
	if (typeof presented !== "string" || presented === "") return false;
	const a = createHash("sha256").update(presented).digest();
	const b = createHash("sha256").update(expected).digest();
	return timingSafeEqual(a, b);
}

/**
 * The file under `webDir` that a request path names, or null when the path
 * leaves the directory or is not a plain path. `/` is the app's index.html.
 */
export function resolveStaticPath(
	webDir: string,
	pathname: string,
): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return null;
	}
	if (!decoded.startsWith("/")) return null;
	// A NUL byte truncates the name in some file APIs; a backslash is a path
	// separator on Windows and never part of a URL this app builds.
	if (decoded.includes("\0") || decoded.includes("\\")) return null;
	const root = resolve(webDir);
	const target = resolve(root, `.${decoded === "/" ? "/index.html" : decoded}`);
	if (!target.startsWith(root + sep)) return null;
	return target;
}

/**
 * The token of this user-data directory: 32 random bytes, hex. Kept in
 * `<userData>/browser-token` (owner-only) and reused by the next host so a
 * tab that is still open reconnects with the token it already holds.
 */
export function loadOrCreateToken(userDataDir: string): string {
	const path = join(userDataDir, TOKEN_FILENAME);
	if (existsSync(path)) {
		const stored = readFileSync(path, "utf-8").trim();
		if (TOKEN_PATTERN.test(stored)) {
			// An older file may have been created with a looser mode.
			chmodSync(path, 0o600);
			return stored;
		}
	}
	const token = randomBytes(32).toString("hex");
	mkdirSync(userDataDir, { recursive: true });
	writeFileSync(path, token, { encoding: "utf-8", mode: 0o600 });
	// `mode` only applies when the file is created; a corrupt one is replaced.
	chmodSync(path, 0o600);
	return token;
}
