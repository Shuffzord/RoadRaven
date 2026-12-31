// What the host checks and serves before a request reaches the Event API
// handlers of src/bun/eventServer.ts: the access rules of ./security.ts on
// every request, the web app's static files, and the tabs' /rpc channel.

import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { WebSocket } from "ws";
import {
	BROWSER_RPC_PATH,
	BROWSER_TOKEN_PARAM,
} from "../../../../shared/browserProtocol.ts";
import type { FrontDecision, FrontHandler } from "./nodeServer";
import {
	type HostRules,
	isAllowedHost,
	isAllowedOrigin,
	resolveStaticPath,
	tokensEqual,
} from "./security";

const CONTENT_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".wasm": "application/wasm",
	".txt": "text/plain; charset=utf-8",
};

const NEXT: FrontDecision = { kind: "next" };

function refuse(status: number, message: string): FrontDecision {
	return {
		kind: "respond",
		response: new Response(message, {
			status,
			headers: {
				"content-type": "text/plain; charset=utf-8",
				"x-content-type-options": "nosniff",
			},
		}),
	};
}

/**
 * A file of the web app. No CORS headers: another origin may not read these
 * responses. The page itself may not be framed — a page that frames it could
 * steer clicks into an app that holds the token in its localStorage.
 */
async function staticFile(
	webDir: string,
	pathname: string,
): Promise<FrontDecision> {
	const path = resolveStaticPath(webDir, pathname);
	if (!path) return refuse(404, "Not found");
	let body: Buffer;
	try {
		body = await readFile(path);
	} catch {
		// Missing, or a directory.
		return refuse(404, "Not found");
	}
	const ext = extname(path).toLowerCase();
	const headers: Record<string, string> = {
		"content-type": CONTENT_TYPES[ext] ?? "application/octet-stream",
		"x-content-type-options": "nosniff",
		// Vite names everything under assets/ by content hash; index.html is
		// the one file that must be fetched again after an upgrade.
		"cache-control": pathname.startsWith("/assets/")
			? "public, max-age=31536000, immutable"
			: "no-cache",
	};
	if (ext === ".html") {
		headers["x-frame-options"] = "DENY";
		headers["content-security-policy"] = "frame-ancestors 'none'";
		// The address may still hold ?t=<token> until the app strips it.
		headers["referrer-policy"] = "no-referrer";
	}
	return {
		kind: "respond",
		response: new Response(new Uint8Array(body), { headers }),
	};
}

interface FrontOptions {
	rules: HostRules;
	token: string;
	webDir: string;
	onTab: (ws: WebSocket) => void;
}

function routeUpgrade(
	req: Request,
	url: URL,
	opts: FrontOptions,
): FrontDecision {
	if (!isAllowedOrigin(req.headers.get("origin"), opts.rules)) {
		return refuse(403, "Forbidden: cross-origin WebSocket.");
	}
	// Both sockets need the token: a tab can read and write files, and the
	// Event API drives every agent tool. Without it any local process, another
	// user of a shared machine included, could edit the workspace's roadmaps.
	// The MCP server gets the token with the address, from the sentinel.
	if (!tokensEqual(url.searchParams.get(BROWSER_TOKEN_PARAM), opts.token)) {
		return refuse(403, "Forbidden: missing or wrong token.");
	}
	// Any other path is an Event API producer (the MCP server).
	if (url.pathname !== BROWSER_RPC_PATH) return NEXT;
	return { kind: "socket", accept: opts.onTab };
}

function routeRequest(
	req: Request,
	url: URL,
	webDir: string,
): FrontDecision | Promise<FrontDecision> {
	if (req.method !== "GET" && req.method !== "HEAD") return NEXT;
	if (url.pathname === BROWSER_RPC_PATH) return NEXT;
	// `GET /` stays the Event API's service marker for non-browser clients.
	if (
		url.pathname === "/" &&
		!(req.headers.get("accept") ?? "").includes("text/html")
	) {
		return NEXT;
	}
	return staticFile(webDir, url.pathname);
}

export function createFrontHandler(opts: FrontOptions): FrontHandler {
	return (req, isUpgrade) => {
		if (!isAllowedHost(req.headers.get("host"), opts.rules)) {
			return refuse(403, "Forbidden: this host name is not served here.");
		}
		const url = new URL(req.url);
		return isUpgrade
			? routeUpgrade(req, url, opts)
			: routeRequest(req, url, opts.webDir);
	};
}
