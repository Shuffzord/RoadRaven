// Browser mode: the tab's WebSocket link to the host, against a fake socket.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	HostError,
	HostLink,
	type LinkState,
} from "../../../src/mainview/browser/hostLink";
import { socketFactory } from "../../helpers/fakeSocket";

const URL = "ws://127.0.0.1:4100/rpc?t=k";
const settle = () => vi.advanceTimersByTimeAsync(0);

function connected(options: ConstructorParameters<typeof HostLink>[0] = {}) {
	const factory = socketFactory();
	const link = new HostLink({ createSocket: factory.createSocket, ...options });
	return { link, factory };
}

async function open(setup = connected()) {
	setup.link.connect(URL);
	setup.factory.last().accept();
	await settle();
	return { ...setup, socket: setup.factory.last() };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("HostLink: requests to the host", () => {
	it("matches each response to its request, in any order", async () => {
		const { link, socket } = await open();
		const first = link.request("loadSettings", {});
		const second = link.request("listThemes", { reservedIds: [] });
		const [a, b] = socket.sent;
		expect(a).toMatchObject({
			type: "request",
			method: "loadSettings",
			params: {},
		});
		expect(b).toMatchObject({ type: "request", method: "listThemes" });
		expect(a.type === "request" && b.type === "request" && a.id !== b.id).toBe(
			true,
		);
		socket.answer("listThemes", { themes: [] });
		socket.answer("loadSettings", { settings: { theme: "amber" } });
		await expect(second).resolves.toEqual({ themes: [] });
		await expect(first).resolves.toEqual({ settings: { theme: "amber" } });
	});

	it("rejects with the host's error message", async () => {
		const { link, socket } = await open();
		const call = link.request("loadFile", { path: "/x.json" });
		const [frame] = socket.requests("loadFile");
		socket.receive({
			type: "response",
			id: frame.id,
			error: { message: "denied" },
		});
		await expect(call).rejects.toThrow("denied");
		// The host's own answer, as opposed to a connection that went.
		await expect(call).rejects.toBeInstanceOf(HostError);
	});

	it("gives up after the time limit, and not at all with a null limit", async () => {
		const { link } = await open();
		const timed = link.request("slow", {}, { timeoutMs: 1000 });
		const untimed = link.request("saveFileAs", {}, { timeoutMs: null });
		const seen = vi.fn();
		untimed.then(seen, seen);
		const expectation = expect(timed).rejects.toThrow(
			"did not answer slow in time",
		);
		await vi.advanceTimersByTimeAsync(1000);
		await expectation;
		await vi.advanceTimersByTimeAsync(600_000);
		expect(seen).not.toHaveBeenCalled();
	});

	it("ignores a response nobody waits for and a frame that is not JSON", async () => {
		const { link, socket } = await open();
		socket.receive({ type: "response", id: "t999", result: 1 });
		socket.receive("not json");
		const call = link.request("ping", {});
		socket.answer("ping", "pong");
		await expect(call).resolves.toBe("pong");
	});

	it("sends a one-way message only while connected", async () => {
		const { link, socket } = await open();
		link.send("note", { a: 1 });
		expect(socket.sent.at(-1)).toEqual({
			type: "message",
			name: "note",
			payload: { a: 1 },
		});
		socket.close();
		const before = socket.sent.length;
		link.send("note", { a: 2 });
		expect(socket.sent.length).toBe(before);
	});
});

describe("HostLink: requests and messages from the host", () => {
	it("answers a host request from a browser-only handler", async () => {
		const { link, socket } = await open();
		link.onRequest("browser.pickPath", async (params: { mode: string }) => ({
			path: `/picked/${params.mode}.json`,
		}));
		socket.receive({
			type: "request",
			id: "h1",
			method: "browser.pickPath",
			params: { mode: "open" },
		});
		await settle();
		expect(socket.sent.at(-1)).toEqual({
			type: "response",
			id: "h1",
			result: { path: "/picked/open.json" },
		});
	});

	it("falls back to the app's handlers, and the browser-only one wins", async () => {
		const { link, socket } = await open();
		link.attachApp({
			requests: { confirmClose: () => ({ allow: true }), shared: () => "app" },
		});
		link.onRequest("shared", () => "browser");
		socket.receive({
			type: "request",
			id: "h1",
			method: "confirmClose",
			params: {},
		});
		socket.receive({ type: "request", id: "h2", method: "shared", params: {} });
		await settle();
		expect(socket.sent.slice(-2)).toEqual([
			{ type: "response", id: "h1", result: { allow: true } },
			{ type: "response", id: "h2", result: "browser" },
		]);
	});

	it("answers with an error for an unknown method or a handler that throws", async () => {
		const { link, socket } = await open();
		link.onRequest("boom", () => {
			throw new Error("broke");
		});
		socket.receive({ type: "request", id: "h1", method: "nope", params: {} });
		socket.receive({ type: "request", id: "h2", method: "boom", params: {} });
		await settle();
		expect(socket.sent.slice(-2)).toEqual([
			{
				type: "response",
				id: "h1",
				error: { message: "This tab has no handler for nope" },
			},
			{ type: "response", id: "h2", error: { message: "broke" } },
		]);
	});

	it("delivers messages to browser-only and app handlers", async () => {
		const { link, socket } = await open();
		const snapshot = vi.fn();
		const eventLog = vi.fn();
		link.onMessage("browser.snapshot", snapshot);
		link.attachApp({ messages: { pushEventLog: eventLog } });
		socket.receive({
			type: "message",
			name: "browser.snapshot",
			payload: { revision: 2 },
		});
		socket.receive({
			type: "message",
			name: "pushEventLog",
			payload: { events: [] },
		});
		socket.receive({ type: "message", name: "unknown", payload: 1 });
		expect(snapshot).toHaveBeenCalledWith({ revision: 2 });
		expect(eventLog).toHaveBeenCalledWith({ events: [] });
	});

	it("holds the app's messages until its handlers are attached", async () => {
		const { link, socket } = await open();
		socket.receive({
			type: "message",
			name: "pushEventApiState",
			payload: { status: "listening" },
		});
		const handler = vi.fn();
		link.attachApp({ messages: { pushEventApiState: handler } });
		expect(handler).toHaveBeenCalledWith({ status: "listening" });
	});

	it("keeps going when a message handler throws", async () => {
		const { link, socket } = await open();
		const next = vi.fn();
		link.onMessage("bad", () => {
			throw new Error("handler bug");
		});
		link.onMessage("good", next);
		socket.receive({ type: "message", name: "bad", payload: null });
		socket.receive({ type: "message", name: "good", payload: 1 });
		expect(next).toHaveBeenCalledWith(1);
	});
});

describe("HostLink: connecting and reconnecting", () => {
	it("runs the handshake first, then sends what waited, in order", async () => {
		const setup = connected();
		const { link, factory } = setup;
		link.setHandshake(async (send) => {
			await send("browser.hello", {});
		});
		link.connect(URL);
		const early = link.request("loadSettings", {});
		const later = link.request("listThemes", {});
		const socket = factory.last();
		expect(socket.url).toBe(URL);
		socket.accept();
		await settle();
		expect(socket.sent.map((f) => f.type === "request" && f.method)).toEqual([
			"browser.hello",
		]);
		expect(link.isOpen()).toBe(false);
		socket.answer("browser.hello", { snapshot: {} });
		await settle();
		expect(link.isOpen()).toBe(true);
		expect(socket.sent.map((f) => f.type === "request" && f.method)).toEqual([
			"browser.hello",
			"loadSettings",
			"listThemes",
		]);
		socket.answer("loadSettings", "s");
		socket.answer("listThemes", "t");
		await expect(Promise.all([early, later])).resolves.toEqual(["s", "t"]);
		await expect(link.whenOpen()).resolves.toBeUndefined();
	});

	it("rejects at once when asked not to wait for the socket", async () => {
		const { link } = connected();
		link.connect(URL);
		await expect(
			link.request("browser.docSync", {}, { queue: false }),
		).rejects.toThrow("Not connected to RoadRaven");
	});

	it("refuses to queue without bound", async () => {
		const { link } = connected();
		link.connect(URL);
		const waiting = Array.from({ length: 500 }, () =>
			link.request("logMessage", {}),
		);
		for (const call of waiting) call.catch(() => undefined);
		await expect(link.request("logMessage", {})).rejects.toThrow(
			"Too many calls",
		);
		link.close();
	});

	it("rejects what was on the wire when the socket closes, then reconnects with a new handshake", async () => {
		const setup = connected({ backoffMs: [100, 300] });
		const hello = vi.fn(
			async (send: (m: string, p: unknown) => Promise<unknown>) => {
				await send("browser.hello", {});
			},
		);
		setup.link.setHandshake(hello);
		const states: LinkState["status"][] = [];
		setup.link.onState((s) => states.push(s.status));
		setup.link.connect(URL);
		const first = setup.factory.last();
		first.accept();
		await settle();
		first.answer("browser.hello", {});
		await settle();

		const onWire = setup.link.request("saveFile", {});
		const lost = expect(onWire).rejects.toThrow("Connection to RoadRaven lost");
		const notAnAnswer = expect(onWire).rejects.not.toBeInstanceOf(HostError);
		first.close();
		await lost;
		await notAnAnswer;
		const queued = setup.link.request("loadSettings", {});
		expect(setup.factory.sockets.length).toBe(1);
		await vi.advanceTimersByTimeAsync(100);
		expect(setup.factory.sockets.length).toBe(2);

		const second = setup.factory.last();
		second.accept();
		await settle();
		second.answer("browser.hello", {});
		await settle();
		expect(hello).toHaveBeenCalledTimes(2);
		second.answer("loadSettings", "after");
		await expect(queued).resolves.toBe("after");
		expect(states).toEqual(["connecting", "open", "reconnecting", "open"]);
	});

	it("backs off further on each failed attempt and starts over after success", async () => {
		const { link, factory } = connected({ backoffMs: [100, 300] });
		link.connect(URL);
		factory.last().close();
		await vi.advanceTimersByTimeAsync(100);
		expect(factory.sockets.length).toBe(2);
		factory.last().close();
		await vi.advanceTimersByTimeAsync(299);
		expect(factory.sockets.length).toBe(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(factory.sockets.length).toBe(3);
		factory.last().close();
		// Past the end of the list the last step repeats.
		await vi.advanceTimersByTimeAsync(300);
		expect(factory.sockets.length).toBe(4);
		factory.last().accept();
		await settle();
		factory.last().close();
		await vi.advanceTimersByTimeAsync(100);
		expect(factory.sockets.length).toBe(5);
	});

	it("drops the socket when the handshake fails", async () => {
		const { link, factory } = connected({ backoffMs: [50] });
		link.setHandshake(async () => {
			throw new Error("host said no");
		});
		link.connect(URL);
		const socket = factory.last();
		socket.accept();
		await settle();
		expect(socket.closed).toBe(true);
		expect(link.isOpen()).toBe(false);
		await vi.advanceTimersByTimeAsync(50);
		expect(factory.sockets.length).toBe(2);
	});

	it("says the host refused the tab when HTTP answers but the socket does not open", async () => {
		const { link, factory } = connected({ probe: async () => true });
		const states: LinkState[] = [];
		link.onState((s) => states.push(s));
		link.connect(URL);
		factory.last().close();
		await settle();
		expect(states.at(-1)).toEqual({ status: "reconnecting", refused: true });
		// A later success clears it.
		await vi.advanceTimersByTimeAsync(250);
		factory.last().accept();
		await settle();
		expect(states.at(-1)).toEqual({ status: "open", refused: false });
	});

	it("does not call an absent host a refusal", async () => {
		const { link, factory } = connected({
			probe: async () => {
				throw new Error("connection refused");
			},
		});
		const states: LinkState[] = [];
		link.onState((s) => states.push(s));
		link.connect(URL);
		factory.last().close();
		await settle();
		expect(states.at(-1)).toEqual({ status: "reconnecting", refused: false });
	});

	it("stops reconnecting once closed, and stops telling an unsubscribed listener", async () => {
		const { link, factory } = connected({ backoffMs: [10] });
		const listener = vi.fn();
		const off = link.onState(listener);
		link.connect(URL);
		factory.last().accept();
		await settle();
		off();
		const calls = listener.mock.calls.length;
		link.close();
		await vi.advanceTimersByTimeAsync(1000);
		expect(factory.sockets.length).toBe(1);
		expect(listener.mock.calls.length).toBe(calls);
	});
});
