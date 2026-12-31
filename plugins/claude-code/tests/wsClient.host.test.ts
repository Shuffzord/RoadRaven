// Browser mode hooks in the connect loop: with no live sentinel the client
// asks embeddedHost for a host, a request that arrives before the connection
// is up waits for it, and a client whose host died takes over.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/sentinel", () => ({ readSentinel: vi.fn() }));
vi.mock("../src/embeddedHost", () => ({
	ensureHost: vi.fn(),
	offerBrowser: vi.fn(),
}));

class MockWebSocket {
	static instances: MockWebSocket[] = [];
	private listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
	send = vi.fn();
	close = vi.fn();
	constructor(public url: string) {
		MockWebSocket.instances.push(this);
	}
	addEventListener(event: string, handler: (...args: unknown[]) => void) {
		if (!this.listeners[event]) this.listeners[event] = [];
		this.listeners[event].push(handler);
	}
	emit(event: string, ...args: unknown[]) {
		for (const h of this.listeners[event] ?? []) h(...args);
	}
}
vi.stubGlobal("WebSocket", MockWebSocket);

import { ensureHost, offerBrowser } from "../src/embeddedHost";
import { readSentinel } from "../src/sentinel";
import { createWsClient } from "../src/wsClient";

const live = {
	ok: true as const,
	port: 47921,
	url: "ws://127.0.0.1:47921",
	startedAt: "2026-12-30T10:00:00.000Z",
	pid: process.pid,
};
const down = { ok: false as const, error: "RoadRaven is not running." };
const options = { source: "claude-code", version: "0.9.3" };

// The sentinel is live once ensureHost() has run, as after a host start.
function sentinelAppearsWithHost(
	outcome: "host" | "client" | "unavailable" = "host",
) {
	let hostUp = false;
	vi.mocked(ensureHost).mockImplementation(async () => {
		hostUp = outcome !== "unavailable";
		return outcome;
	});
	vi.mocked(readSentinel).mockImplementation(async () =>
		hostUp ? live : down,
	);
	return {
		hostDies() {
			hostUp = false;
		},
	};
}

describe("wsClient in browser mode", () => {
	beforeEach(() => {
		MockWebSocket.instances = [];
		vi.clearAllMocks();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("does not ask for a host while a desktop app or a host is running", async () => {
		vi.mocked(readSentinel).mockResolvedValue(live);
		const client = createWsClient(options);
		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));

		expect(ensureHost).not.toHaveBeenCalled();
		// The first look is a single read: a cold start must not wait 3 s.
		expect(vi.mocked(readSentinel).mock.calls[0]).toEqual([{ maxAttempts: 1 }]);
		await client.close();
	});

	it("asks for a host when the sentinel looks live but nothing takes the connection (a leftover file, pid reused)", async () => {
		vi.mocked(readSentinel).mockResolvedValue(live);
		vi.mocked(ensureHost).mockResolvedValue("host");
		const client = createWsClient(options);
		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
		expect(ensureHost).not.toHaveBeenCalled();

		MockWebSocket.instances[0].emit("error");

		expect(ensureHost).toHaveBeenCalledTimes(1);
		await client.close();
	});

	it("connects to the host it just started without making the first call fail", async () => {
		vi.mocked(readSentinel).mockResolvedValue(live);
		vi.mocked(ensureHost).mockResolvedValue("host");
		const client = createWsClient(options);
		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
		const call = client.request("getOpenFile", {});

		// The leftover sentinel's address refuses; the host starts here.
		MockWebSocket.instances[0].emit("error");
		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));
		MockWebSocket.instances[1].emit("open");

		await vi.waitFor(() =>
			expect(
				MockWebSocket.instances[1].send.mock.calls.some(([frame]) =>
					String(frame).includes('"getOpenFile"'),
				),
			).toBe(true),
		);
		void call.catch(() => undefined);
		await client.close();
	});

	it.each([
		"host",
		"client",
	] as const)("starts or awaits the host when nothing is running, then connects (%s)", async (outcome) => {
		sentinelAppearsWithHost(outcome);
		const client = createWsClient(options);
		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));

		expect(ensureHost).toHaveBeenCalledTimes(1);
		expect(MockWebSocket.instances[0].url).toBe(live.url);
		await client.close();
	});

	it("opens no socket where no host can be started (the desktop app's copy)", async () => {
		sentinelAppearsWithHost("unavailable");
		const client = createWsClient(options);
		await vi.waitFor(() => expect(ensureHost).toHaveBeenCalled());

		await expect(client.request("getRoadmap", {})).rejects.toThrow(
			"Not connected to RoadRaven Event API.",
		);
		expect(MockWebSocket.instances).toHaveLength(0);
		await client.close();
	});

	it("makes a request that arrives during a cold start wait for the connection", async () => {
		sentinelAppearsWithHost();
		const client = createWsClient(options);
		const answer = client.request<{ ok: boolean }>("getRoadmap", {});

		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
		const ws = MockWebSocket.instances[0];
		expect(ws.send).not.toHaveBeenCalled();
		ws.emit("open");
		await vi.waitFor(() => expect(ws.send).toHaveBeenCalledTimes(2));

		const sent = JSON.parse(ws.send.mock.calls[1][0] as string);
		expect(sent).toMatchObject({ type: "request", method: "getRoadmap" });
		ws.emit("message", {
			data: JSON.stringify({
				type: "response",
				id: sent.id,
				result: { ok: true },
			}),
		});
		await expect(answer).resolves.toEqual({ ok: true });
		// One attempt served both the connect loop and the request.
		expect(MockWebSocket.instances).toHaveLength(1);
		expect(ensureHost).toHaveBeenCalledTimes(1);
		await client.close();
	});

	it("offers the browser on a request, not on connecting", async () => {
		sentinelAppearsWithHost();
		const client = createWsClient(options);
		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
		MockWebSocket.instances[0].emit("open");
		expect(offerBrowser).not.toHaveBeenCalled();

		const unanswered = client.request("getRoadmap", {});
		expect(offerBrowser).toHaveBeenCalledTimes(1);
		MockWebSocket.instances[0].emit("close");
		await expect(unanswered).rejects.toThrow(/disconnected during request/);
		await client.close();
	});

	it("takes over as host when the host it was connected to dies", async () => {
		vi.useFakeTimers();
		const world = sentinelAppearsWithHost("client");
		const client = createWsClient(options);
		await vi.advanceTimersByTimeAsync(0);
		const first = MockWebSocket.instances[0];
		first.emit("open");
		expect(ensureHost).toHaveBeenCalledTimes(1);

		// The host process is killed: its socket closes, its sentinel is dead.
		world.hostDies();
		vi.mocked(ensureHost).mockImplementation(async () => {
			vi.mocked(readSentinel).mockResolvedValue(live);
			return "host";
		});
		first.emit("close");
		expect(client.isConnected()).toBe(false);

		// The reconnect loop (500 ms + jitter) asks for a host again.
		await vi.advanceTimersByTimeAsync(800);
		expect(ensureHost).toHaveBeenCalledTimes(2);
		expect(MockWebSocket.instances).toHaveLength(2);
		MockWebSocket.instances[1].emit("open");
		expect(client.isConnected()).toBe(true);
		await client.close();
	});

	it("takes over at once when a request arrives before the reconnect timer", async () => {
		const world = sentinelAppearsWithHost("client");
		const client = createWsClient(options);
		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
		MockWebSocket.instances[0].emit("open");

		world.hostDies();
		vi.mocked(ensureHost).mockImplementation(async () => {
			vi.mocked(readSentinel).mockResolvedValue(live);
			return "host";
		});
		MockWebSocket.instances[0].emit("close");
		const answer = client.request("getRoadmap", {});

		await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));
		const ws = MockWebSocket.instances[1];
		ws.emit("open");
		await vi.waitFor(() => expect(ws.send).toHaveBeenCalledTimes(2));
		const sent = JSON.parse(ws.send.mock.calls[1][0] as string);
		ws.emit("message", {
			data: JSON.stringify({ type: "response", id: sent.id, result: 1 }),
		});
		await expect(answer).resolves.toBe(1);
		await client.close();
	});
});
