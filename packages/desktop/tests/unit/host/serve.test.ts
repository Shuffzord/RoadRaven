// src/host/serve.ts: the slice of Bun.serve that src/bun/eventServer.ts uses,
// on node:http + ws. The event server's port scan depends on a synchronous
// EADDRINUSE from `serve`, which is what bindNodeServer's pre-bind preserves.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
	PORT_FALLBACK_RANGE,
	type StartOptions,
	startEventServer,
} from "../../../src/bun/eventServer";
import {
	type BoundServer,
	bindNodeServer,
	type ServeSocket,
} from "../../../src/host/serve";
import { connect, handshakeStatus } from "./hostHarness";

const HOST = "127.0.0.1";

function listenOn(port: number): Promise<Server> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(port, HOST, () => resolve(server));
	});
}

describe("bindNodeServer", () => {
	const open: Array<{ close(): unknown }> = [];
	afterEach(async () => {
		for (const server of open.splice(0)) await server.close();
	});

	async function bind(candidates: number[]): Promise<BoundServer> {
		const bound = await bindNodeServer(candidates, HOST);
		if (!bound) throw new Error("no candidate port was free");
		open.push(bound);
		return bound;
	}

	it("binds the first free candidate and skips taken ones", async () => {
		const blocker = await listenOn(0);
		open.push({ close: () => new Promise((r) => blocker.close(r)) });
		const taken = (blocker.address() as AddressInfo).port;

		const bound = await bind([taken, 0]);
		expect(bound.port).not.toBe(taken);
		expect(bound.port).toBeGreaterThan(0);
	});

	it("returns null when every candidate is taken", async () => {
		const blocker = await listenOn(0);
		open.push({ close: () => new Promise((r) => blocker.close(r)) });
		const taken = (blocker.address() as AddressInfo).port;
		expect(await bindNodeServer([taken], HOST)).toBeNull();
	});

	it("serve() throws EADDRINUSE synchronously for any port but the bound candidate", async () => {
		const bound = await bind([0]);
		const options = {
			fetch: () => new Response("ok"),
			websocket: { message: () => undefined },
		};
		let thrown: unknown;
		try {
			bound.serve({ ...options, port: 47999 });
		} catch (err) {
			thrown = err;
		}
		expect((thrown as NodeJS.ErrnoException).code).toBe("EADDRINUSE");
		expect(bound.serve({ ...options, port: 0 }).port).toBe(bound.port);
	});

	it("answers fetch, runs the error handler, and reports HEAD without a body", async () => {
		const bound = await bind([0]);
		bound.serve({
			port: 0,
			error: (err) => new Response(`handled: ${err.message}`, { status: 500 }),
			fetch: (req) => {
				const url = new URL(req.url);
				if (url.pathname === "/boom") throw new Error("boom");
				return Response.json({
					path: url.pathname,
					method: req.method,
					host: req.headers.get("host"),
				});
			},
			websocket: { message: () => undefined },
		});
		const base = `http://${HOST}:${bound.port}`;

		const ok = await fetch(`${base}/hello?x=1`);
		expect(await ok.json()).toEqual({
			path: "/hello",
			method: "GET",
			host: `${HOST}:${bound.port}`,
		});

		const failed = await fetch(`${base}/boom`);
		expect(failed.status).toBe(500);
		expect(await failed.text()).toBe("handled: boom");

		const head = await fetch(`${base}/hello`, { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(await head.text()).toBe("");
	});

	it("upgrades through srv.upgrade and delivers text as string, binary as bytes", async () => {
		const bound = await bind([0]);
		const seen: Array<string | number> = [];
		let closed: { id: number; code: number } | null = null;
		bound.serve<{ id: number }>({
			port: 0,
			fetch: (req, srv) => {
				if (srv.upgrade(req, { data: { id: 7 } })) return undefined;
				return new Response("Upgrade required", { status: 426 });
			},
			websocket: {
				open: (ws) => ws.send(`hello ${ws.data.id}`),
				message: (ws: ServeSocket<{ id: number }>, raw) => {
					seen.push(typeof raw === "string" ? raw : raw.byteLength);
					ws.send(JSON.stringify({ echo: typeof raw }));
				},
				close: (ws, code) => {
					closed = { id: ws.data.id, code };
				},
			},
		});

		// A plain request to a WebSocket-only server is not upgraded.
		const plain = await fetch(`http://${HOST}:${bound.port}/`);
		expect(plain.status).toBe(426);

		const ws = new WebSocket(`ws://${HOST}:${bound.port}/`);
		const received: string[] = [];
		ws.on("message", (raw) => received.push(raw.toString()));
		await new Promise((resolve) => ws.once("open", resolve));
		// Client frames are masked; one over 125 bytes also takes the extended
		// length path, and 200 kB spans several TCP reads.
		ws.send("short");
		ws.send("y".repeat(300));
		ws.send("z".repeat(200_000));
		ws.send(Buffer.from([1, 2, 3]));
		await expect.poll(() => received.length).toBe(5);
		expect(received[0]).toBe("hello 7");
		expect(seen).toEqual(["short", "y".repeat(300), "z".repeat(200_000), 3]);

		ws.close(1000);
		await expect.poll(() => closed).toEqual({ id: 7, code: 1000 });
	});

	it("lets the front handler refuse, take, or pass on a request", async () => {
		const bound = await bind([0]);
		const taken: string[] = [];
		bound.setFront((req, isUpgrade) => {
			const { pathname } = new URL(req.url);
			if (pathname === "/denied") {
				return {
					kind: "respond",
					response: new Response("no", { status: 403 }),
				};
			}
			if (isUpgrade && pathname === "/mine") {
				return {
					kind: "socket",
					accept: (ws) => {
						taken.push(pathname);
						ws.send(JSON.stringify({ type: "message", name: "front" }));
					},
				};
			}
			return { kind: "next" };
		});
		bound.serve({
			port: 0,
			fetch: (req, srv) =>
				srv.upgrade(req, { data: null })
					? undefined
					: new Response("from fetch"),
			websocket: {
				open: (ws) => ws.send(JSON.stringify({ type: "message", name: "bun" })),
				message: () => undefined,
			},
		});
		const http = `http://${HOST}:${bound.port}`;
		const wsUrl = `ws://${HOST}:${bound.port}`;

		expect((await fetch(`${http}/denied`)).status).toBe(403);
		expect(await (await fetch(`${http}/other`)).text()).toBe("from fetch");
		expect(await handshakeStatus(`${wsUrl}/denied`)).toBe(403);

		const mine = await connect(`${wsUrl}/mine`);
		expect((await mine.next((f) => f.type === "message")).name).toBe("front");
		expect(taken).toEqual(["/mine"]);
		const other = await connect(`${wsUrl}/events`);
		expect((await other.next((f) => f.type === "message")).name).toBe("bun");
		await mine.close();
		await other.close();
	});

	it("stop(true) ends open sockets and frees the port", async () => {
		const bound = await bind([0]);
		const server = bound.serve({
			port: 0,
			fetch: (req, srv) =>
				srv.upgrade(req, { data: null }) ? undefined : new Response("x"),
			websocket: { message: () => undefined },
		});
		const ws = new WebSocket(`ws://${HOST}:${bound.port}/`);
		await new Promise((resolve) => ws.once("open", resolve));
		const closed = new Promise((resolve) => ws.once("close", resolve));

		await server.stop(true);
		await closed;
		// The port can be bound again at once.
		const again = await listenOn(bound.port);
		await new Promise((resolve) => again.close(resolve));
	});
});

describe("startEventServer on the Node serve", () => {
	const quiet: Omit<StartOptions, "requestedPort" | "isUserSpecified"> = {
		appVersion: "0.9.3",
		isWizardCopyCurrent: () => true,
		onFlush: () => undefined,
		onEvent: () => undefined,
		onError: () => undefined,
		onConnectionChange: () => undefined,
		onAgentRequest: () => undefined,
	};

	it("keeps its port scan: the next port is used when the first is taken", async () => {
		const blocker = await listenOn(0);
		const taken = (blocker.address() as AddressInfo).port;
		const candidates = Array.from(
			{ length: PORT_FALLBACK_RANGE },
			(_, i) => taken + i,
		);
		const bound = await bindNodeServer(candidates, HOST);
		if (!bound) throw new Error("no candidate port was free");
		try {
			const started = await startEventServer({
				...quiet,
				requestedPort: taken,
				isUserSpecified: false,
				serve: bound.serve as unknown as NonNullable<StartOptions["serve"]>,
			});
			if (!started.ok) throw new Error("event server did not start");
			expect(started.handle.port).toBe(bound.port);
			expect(started.handle.port).toBeGreaterThan(taken);
			expect(started.handle.port).toBeLessThan(taken + PORT_FALLBACK_RANGE);

			const marker = await fetch(`http://${HOST}:${bound.port}/`);
			expect(await marker.json()).toEqual({
				service: "roadraven-event-api",
				ok: true,
			});
			await started.handle.stop();
		} finally {
			await bound.close();
			await new Promise((resolve) => blocker.close(resolve));
		}
	});

	it("reports in_use, as with Bun, when the one user-specified port is taken", async () => {
		const blocker = await listenOn(0);
		const taken = (blocker.address() as AddressInfo).port;
		const free = await bindNodeServer([0], HOST);
		if (!free) throw new Error("no free port");
		try {
			// The host holds some other port; the event server asks for `taken`.
			const started = await startEventServer({
				...quiet,
				requestedPort: taken,
				isUserSpecified: true,
				serve: free.serve as unknown as NonNullable<StartOptions["serve"]>,
			});
			expect(started).toEqual({
				ok: false,
				error: "in_use",
				attempted: [taken],
			});
		} finally {
			await free.close();
			await new Promise((resolve) => blocker.close(resolve));
		}
	});
});
