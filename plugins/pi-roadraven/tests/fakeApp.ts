// A stand-in for the RoadRaven app's Event API: a bare WebSocket server on 127.0.0.1 (node:http
// upgrade plus RFC 6455 text framing, so the tests need no WebSocket package) and a sentinel file
// in a temp dir pointing at it.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Frame = Record<string, unknown>;

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encode(text: string): Buffer {
	const body = Buffer.from(text);
	const len = body.length;
	const head =
		len < 126
			? Buffer.from([0x81, len])
			: Buffer.from([0x81, 126, len >> 8, len & 0xff]);
	return Buffer.concat([head, body]);
}

function payloadStart(buf: Buffer): [number, number] | undefined {
	const short = buf[1] & 0x7f;
	if (short < 126) return [2, short];
	if (short === 126)
		return buf.length < 4 ? undefined : [4, buf.readUInt16BE(2)];
	return buf.length < 10 ? undefined : [10, Number(buf.readBigUInt64BE(2))];
}

// Split complete client frames (always masked) off `buf`; returns what is left over.
function decode(buf: Buffer, onText: (s: string) => void): Buffer {
	while (buf.length >= 2) {
		const at = payloadStart(buf);
		if (!at) break;
		const [offset, len] = at;
		const end = offset + 4 + len;
		if (buf.length < end) break;
		const mask = buf.subarray(offset, offset + 4);
		const data = Buffer.from(buf.subarray(offset + 4, end));
		for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
		if ((buf[0] & 0x0f) === 1) onText(data.toString());
		buf = buf.subarray(end);
	}
	return buf;
}

export type FakeApp = {
	sentinelPath: string;
	port: number;
	frames: Frame[];
	connections: () => number;
	// Called with each frame the client sends, after it is recorded.
	onFrame: (f: Frame) => void;
	send: (f: Frame) => void;
	drop: () => void;
	stop: () => Promise<void>;
};

export async function startFakeApp(): Promise<FakeApp> {
	const dir = mkdtempSync(join(tmpdir(), "rr-pi-client-"));
	const sentinelPath = join(dir, "event-api.json");
	const sockets: Socket[] = [];
	const app: FakeApp = {
		sentinelPath,
		port: 0,
		frames: [],
		connections: () => sockets.length,
		onFrame: () => {
			// replaced by each test
		},
		send: (f) => sockets.at(-1)?.write(encode(JSON.stringify(f))),
		drop: () => {
			for (const s of sockets) s.destroy();
		},
		stop: async () => {
			app.drop();
			await new Promise((r) => server.close(r));
			rmSync(dir, { recursive: true, force: true });
		},
	};
	const server: Server = createServer();
	server.on("upgrade", (req, socket: Socket) => {
		const accept = createHash("sha1")
			.update(`${req.headers["sec-websocket-key"]}${WS_GUID}`)
			.digest("base64");
		socket.write(
			`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
		);
		sockets.push(socket);
		let pending: Buffer = Buffer.alloc(0);
		socket.on("data", (chunk: Buffer) => {
			pending = decode(Buffer.concat([pending, chunk]), (text) => {
				const f = JSON.parse(text) as Frame;
				app.frames.push(f);
				app.onFrame(f);
			});
		});
		socket.on("error", () => {
			// a client that goes away is the point of some tests
		});
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	app.port = (server.address() as AddressInfo).port;
	writeSentinel(sentinelPath, app.port, process.pid);
	return app;
}

// What the fake app answers a request with: a result, or an error with the app's code.
export type Reply =
	| { result: unknown }
	| { error: { code: string; message: string } };

// Answers every request frame with `handle`'s reply.
export function answer(
	app: FakeApp,
	handle: (method: string, params: Record<string, unknown>) => Reply,
) {
	app.onFrame = (f) => {
		if (f.type !== "request") return;
		const params = (f.params ?? {}) as Record<string, unknown>;
		app.send({
			type: "response",
			id: f.id,
			...handle(String(f.method), params),
		});
	};
}

// The request frames the client sent, of one method.
export const requests = (app: FakeApp, method: string) =>
	app.frames.filter((f) => f.type === "request" && f.method === method);

export function writeSentinel(path: string, port: number, pid: number) {
	writeFileSync(
		path,
		JSON.stringify({
			port,
			url: `ws://127.0.0.1:${port}`,
			startedAt: new Date().toISOString(),
			pid,
		}),
	);
}
