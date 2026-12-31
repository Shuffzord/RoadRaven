/** @vitest-environment jsdom */
// Browser mode: the stand-in for Electrobun's view API that the web build
// gives src/mainview/rpc.ts, over a fake socket.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeSocket, socketFactory } from "../../helpers/fakeSocket";

const { factory } = vi.hoisted(() => ({
	factory: { current: null as ReturnType<typeof socketFactory> | null },
}));

vi.mock("../../../src/mainview/browser/hostLink", async (original) => {
	const actual =
		await original<typeof import("../../../src/mainview/browser/hostLink")>();
	const { socketFactory: make } = await import("../../helpers/fakeSocket");
	factory.current = make();
	const link = new actual.HostLink({
		createSocket: factory.current.createSocket,
	});
	return { ...actual, hostLink: () => link };
});

import { BROWSER_REQUEST_ROUTES } from "../../../../../shared/browserProtocol";
import {
	Electroview,
	setDocumentGate,
} from "../../../src/mainview/browser/electroviewWs";
import { hostLink } from "../../../src/mainview/browser/hostLink";
import {
	settlePick,
	usePathDialogStore,
} from "../../../src/mainview/browser/pathDialogStore";

const pushEventLog = vi.fn();
const agentRequest = vi.fn(async () => ({ ok: true, data: 1 }));

// What rpc.ts does at module load.
const rpc = Electroview.defineRPC({
	maxRequestTime: 120_000,
	handlers: {
		requests: { agentRequest },
		messages: { pushEventLog },
	},
});
const electroview = new Electroview({ rpc });

let socket: FakeSocket;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
	hostLink().connect("ws://127.0.0.1:4100/rpc?t=k");
	socket = factory.current?.last() as FakeSocket;
	socket.accept();
	await settle();
});

afterEach(() => {
	hostLink().close();
	setDocumentGate(null);
	usePathDialogStore.setState({ picks: [] });
	vi.restoreAllMocks();
});

describe("Electroview stand-in", () => {
	it("exposes rpc the way the renderer reads it", () => {
		expect(electroview.rpc).toBe(rpc);
		expect(typeof electroview.rpc?.request.loadSettings).toBe("function");
		// Awaiting the proxy itself must not turn into a call named "then".
		expect((rpc.request as Record<string, unknown>).then).toBeUndefined();
	});

	it("sends rpc.request.<name>(params) to the host and resolves with its answer", async () => {
		const call = rpc.request.loadSettings({});
		expect(socket.requests("loadSettings")[0]).toMatchObject({ params: {} });
		socket.answer("loadSettings", { settings: { theme: "amber" } });
		await expect(call).resolves.toEqual({ settings: { theme: "amber" } });
	});

	it("hands host messages and host requests to the handlers rpc.ts defined", async () => {
		socket.receive({
			type: "message",
			name: "pushEventLog",
			payload: { events: [] },
		});
		expect(pushEventLog).toHaveBeenCalledWith({ events: [] });
		socket.receive({
			type: "request",
			id: "h7",
			method: "agentRequest",
			params: { tool: "getRoadmap", args: {} },
		});
		await settle();
		expect(agentRequest).toHaveBeenCalledWith({ tool: "getRoadmap", args: {} });
		expect(socket.sent.at(-1)).toEqual({
			type: "response",
			id: "h7",
			result: { ok: true, data: 1 },
		});
	});

	it("sends rpc.send.<name>(payload) as a message", () => {
		rpc.send.note({ a: 1 });
		expect(socket.sent.at(-1)).toEqual({
			type: "message",
			name: "note",
			payload: { a: 1 },
		});
	});
});

describe("calls answered in the tab", () => {
	it("setWindowTitle sets the tab's title without asking the host", async () => {
		await rpc.request.setWindowTitle({ title: "plan.json — RoadRaven" });
		expect(document.title).toBe("plan.json — RoadRaven");
		expect(socket.sent).toEqual([]);
	});

	it("openExternal opens https links only", async () => {
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		await expect(
			rpc.request.openExternal({ url: "https://github.com/x/y" }),
		).resolves.toEqual({ ok: true });
		expect(open).toHaveBeenCalledWith(
			"https://github.com/x/y",
			"_blank",
			"noopener,noreferrer",
		);
		for (const url of [
			"http://example.test",
			"javascript:alert(1)",
			"file:///etc/passwd",
		]) {
			await expect(rpc.request.openExternal({ url })).resolves.toEqual({
				ok: false,
			});
		}
		expect(open).toHaveBeenCalledTimes(1);
	});

	it("setNodeAllowlist is answered without sending the node ids", async () => {
		await expect(
			rpc.request.setNodeAllowlist({
				nodeIds: ["a"],
				statusIds: [],
				statusAliases: {},
			}),
		).resolves.toEqual({ ok: true });
		expect(socket.sent).toEqual([]);
	});

	it('openFilePicker shows the path dialog and answers its path, or "" when cancelled', async () => {
		const picked = rpc.request.openFilePicker({});
		await settle();
		const [pick] = usePathDialogStore.getState().picks;
		expect(pick.params).toMatchObject({ mode: "open", extensions: ["json"] });
		settlePick(pick, "/work/plan.json");
		await expect(picked).resolves.toBe("/work/plan.json");

		const cancelled = rpc.request.openFilePicker({});
		await settle();
		settlePick(usePathDialogStore.getState().picks[0], null);
		await expect(cancelled).resolves.toBe("");
		expect(socket.sent).toEqual([]);
	});
});

describe("the routing table", () => {
	it("is what decides which requests leave the tab", async () => {
		vi.spyOn(window, "open").mockReturnValue(null);
		for (const [method, route] of Object.entries(BROWSER_REQUEST_ROUTES)) {
			const before = socket.sent.length;
			// Never answered here: only whether a frame went out matters.
			rpc.request[method]({ url: "https://example.test", title: "t" }).catch(
				() => undefined,
			);
			await settle();
			const sent = socket.sent.slice(before);
			if (route === "tab" || route === "ignored") {
				expect(sent, method).toEqual([]);
			} else {
				expect(sent, method).toMatchObject([{ type: "request", method }]);
			}
		}
	});

	it("leaves a name that is no request to the host, inherited object keys included", async () => {
		for (const method of ["nope", "constructor", "toString"]) {
			rpc.request[method]({}).catch(() => undefined);
			await settle();
			expect(socket.requests(method)).toHaveLength(1);
		}
	});
});

describe("document gate", () => {
	it("wraps the calls that replace or save the document, and only those", async () => {
		const gate = vi.fn((_method: string, params: unknown, forward) =>
			forward({ ...(params as object), _sync: { docKey: "k", revision: 3 } }),
		);
		setDocumentGate(gate);
		for (const method of [
			"loadFile",
			"newFile",
			"closeFile",
			"saveFile",
			"saveFileAs",
		]) {
			const call = rpc.request[method]({ path: "/p" });
			expect(socket.requests(method)[0].params).toEqual({
				path: "/p",
				_sync: { docKey: "k", revision: 3 },
			});
			socket.answer(method, { done: method });
			await expect(call).resolves.toEqual({ done: method });
		}
		expect(gate).toHaveBeenCalledTimes(5);
		const plain = rpc.request.loadSettings({});
		socket.answer("loadSettings", {});
		await plain;
		expect(gate).toHaveBeenCalledTimes(5);
	});

	it("forwards document calls unchanged when no gate is set", async () => {
		const call = rpc.request.saveFile({ schema: null, filePath: "/p" });
		expect(socket.requests("saveFile")[0].params).toEqual({
			schema: null,
			filePath: "/p",
		});
		socket.answer("saveFile", { ok: true });
		await expect(call).resolves.toEqual({ ok: true });
	});
});
