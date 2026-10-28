import {
	decisionLine,
	framed,
	goneToast,
	nextText,
	partialText,
	revealFailure,
	sentText,
	uatNoteLine,
} from "@roadraven/hud-core/plan";
import { flatten, type RawNode } from "@roadraven/hud-core/roadmap";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type ActionsHost, CUSTOM_TYPE, createActions } from "../src/actions";
import { createRoadRavenClient, type RoadRavenClient } from "../src/client";
import { liveData } from "../src/live";
import type { PaneData } from "../src/pane";
import {
	answer,
	type FakeApp,
	type Reply,
	requests,
	startFakeApp,
} from "./fakeApp";

const tree = (): RawNode[] => [
	{
		id: "root",
		title: "Pi plan",
		status: "in-progress",
		children: [
			{ id: "u1", title: "Check one", type: "uat", status: "in-progress" },
			{ id: "u2", title: "Check two", type: "uat", status: "in-progress" },
			{ id: "b", title: "Later", status: "not-started" },
		],
	},
];

const NODES = flatten(tree());
const node = (id: string) => {
	const n = NODES.find((x) => x.id === id);
	if (!n) throw new Error(id);
	return n;
};

const ok = (result: unknown = {}): Reply => ({ result });
const fail = (code: string, message = `${code} happened`): Reply => ({
	error: { code, message },
});

let app: FakeApp | undefined;
let client: RoadRavenClient | undefined;

afterEach(async () => {
	await client?.close();
	client = undefined;
	await app?.stop();
	app = undefined;
});

type Overrides = Partial<Record<string, (n: number) => Reply>>;

// The fake app with the tree open at revision 7; `over` replaces a method's reply (its nth call).
async function setup(over: Overrides = {}, isIdle = true) {
	app = await startFakeApp();
	const calls: Record<string, number> = {};
	answer(app, (method) => {
		calls[method] = (calls[method] ?? 0) + 1;
		const custom = over[method];
		if (custom) return custom(calls[method]);
		if (method === "getRoadmap")
			return ok({
				schema: { title: "Doc", nodes: tree() },
				filePath: "/r.json",
				revision: 7,
			});
		return ok();
	});
	client = createRoadRavenClient({
		source: "pi-roadraven",
		sentinelPath: app.sentinelPath,
	});
	const data: PaneData = { ...liveData(), error: null };
	data.snap = { title: "Pi plan", nodes: NODES };
	const notes: { text: string; level: string }[] = [];
	const host = {
		client,
		pi: { sendUserMessage: vi.fn(), sendMessage: vi.fn() },
		isIdle: () => isIdle,
		data: () => data,
		apply: (fn: (d: PaneData) => void) => fn(data),
		notify: (text: string, level: string) => notes.push({ text, level }),
		refresh: vi.fn(() => Promise.resolve()),
	} satisfies ActionsHost;
	return { app, data, notes, host, actions: createActions(host) };
}

// One Pass without a note, one Fail with a note, and a note for the batch.
function decide(data: PaneData) {
	data.decided = { u1: "pass", u2: "fail" };
	data.itemText = { u2: "Pane overlaps the editor" };
	data.noteText = "ship it";
}

const sentLines = () => [
	decisionLine(node("u1"), "pass", undefined),
	decisionLine(node("u2"), "fail", "Pane overlaps the editor"),
];

describe("Send", () => {
	test("writes both statuses in one updateNodes, appends the Fail note, prompts once", async () => {
		const { app, data, host, actions } = await setup();
		decide(data);
		await actions.send();
		const updates = requests(app, "updateNodes");
		expect(updates).toHaveLength(1);
		expect(updates[0]?.params).toEqual({
			updates: [
				{ nodeId: "u1", status: "completed", metadata: { uat: "pass" } },
				{ nodeId: "u2", status: "blocked", metadata: { uat: "fail" } },
			],
			expectedRevision: 7,
		});
		const notes = requests(app, "updateNodeNotes");
		expect(notes).toHaveLength(1);
		expect(notes[0]?.params).toEqual({
			nodeId: "u2",
			mode: "append",
			notes: uatNoteLine("fail", "Pane overlaps the editor"),
		});
		expect(host.pi.sendUserMessage).toHaveBeenCalledTimes(1);
		expect(host.pi.sendUserMessage).toHaveBeenCalledWith(
			framed(sentText(2, sentLines(), "ship it")),
		);
		expect(host.pi.sendMessage).not.toHaveBeenCalled();
	});

	test("clears the marks and notes on success, records the send, and refreshes", async () => {
		const { data, host, notes, actions } = await setup();
		decide(data);
		await actions.send();
		expect(data.decided).toEqual({});
		expect(data.itemText).toEqual({});
		expect(data.noteText).toBe("");
		expect(data.sending).toBe(false);
		expect(data.lastSent).toMatchObject({ count: 2, isAwake: true });
		expect(host.refresh).toHaveBeenCalledTimes(1);
		expect(notes.at(-1)?.text).toContain("UAT sent: 2 item(s)");
	});

	test("a stale revision re-reads once and retries the write", async () => {
		const { app, data, host, actions } = await setup({
			updateNodes: (n) => (n === 1 ? fail("stale_write") : ok()),
		});
		decide(data);
		await actions.send();
		expect(requests(app, "getRoadmap")).toHaveLength(2);
		expect(requests(app, "updateNodes")).toHaveLength(2);
		expect(host.pi.sendUserMessage).toHaveBeenCalledTimes(1);
	});

	test("a second stale revision gives up without prompting", async () => {
		const { app, data, host, notes, actions } = await setup({
			updateNodes: () => fail("stale_write"),
		});
		decide(data);
		await actions.send();
		expect(requests(app, "updateNodes")).toHaveLength(2);
		expect(host.pi.sendUserMessage).not.toHaveBeenCalled();
		expect(notes.at(-1)?.text).toContain("couldn't send UAT decisions");
		expect(data.decided).toEqual({ u1: "pass", u2: "fail" });
	});

	test("notes that fail to append: the session still hears the decisions, and the user is told", async () => {
		const { data, host, notes, actions } = await setup({
			updateNodeNotes: () => fail("internal", "disk full"),
		});
		decide(data);
		await actions.send();
		expect(host.pi.sendUserMessage).not.toHaveBeenCalled();
		expect(host.pi.sendMessage).toHaveBeenCalledTimes(1);
		const [message, options] = host.pi.sendMessage.mock.calls[0] ?? [];
		expect(message).toEqual({
			customType: CUSTOM_TYPE,
			content: framed(
				partialText(
					2,
					sentLines(),
					[node("u2")],
					"Error (internal): disk full",
				),
			),
			display: true,
		});
		expect(options).toEqual({ triggerTurn: false });
		expect(notes.at(-1)).toEqual({
			text: "RoadRaven · couldn't send UAT decisions: Error (internal): disk full",
			level: "error",
		});
		// The written-and-noteless Pass is done; the Fail's note can be sent again.
		expect(data.decided).toEqual({ u2: "fail" });
		expect(data.sending).toBe(false);
		expect(host.refresh).toHaveBeenCalledTimes(1);
	});

	test("idle: the prompt starts a turn; busy: it follows the current one; both are on it", async () => {
		const idle = await setup({}, true);
		decide(idle.data);
		await idle.actions.send();
		expect(idle.host.pi.sendUserMessage.mock.calls[0]).toHaveLength(1);
		expect(idle.data.lastSent?.isAwake).toBe(true);
		await client?.close();
		await app?.stop();

		const busy = await setup({}, false);
		decide(busy.data);
		await busy.actions.send();
		expect(busy.host.pi.sendUserMessage).toHaveBeenCalledWith(
			framed(sentText(2, sentLines(), "ship it")),
			{ deliverAs: "followUp" },
		);
		// A follow-up runs on its own after the current turn: the agent is on it, as when idle.
		expect(busy.data.lastSent?.isAwake).toBe(true);
	});

	test("a second Send while one runs does nothing", async () => {
		const { app, data, host, actions } = await setup();
		decide(data);
		const first = actions.send();
		expect(data.sending).toBe(true);
		await actions.send();
		await first;
		expect(requests(app, "updateNodes")).toHaveLength(1);
		expect(host.pi.sendUserMessage).toHaveBeenCalledTimes(1);
	});

	test("nothing marked: no write, a hint", async () => {
		const { app, host, notes, actions } = await setup();
		await actions.send();
		expect(requests(app, "getRoadmap")).toHaveLength(0);
		expect(host.pi.sendUserMessage).not.toHaveBeenCalled();
		expect(notes[0]?.level).toBe("warning");
	});
});

describe("Next", () => {
	test("writes priority next and tells the session without starting a turn", async () => {
		const { app, host, notes, actions } = await setup();
		await actions.next("b");
		const updates = requests(app, "updateNodes");
		expect(updates).toHaveLength(1);
		expect(updates[0]?.params).toEqual({
			updates: [{ nodeId: "b", metadata: { priority: "next" } }],
			expectedRevision: 7,
		});
		expect(host.pi.sendUserMessage).not.toHaveBeenCalled();
		expect(host.pi.sendMessage).toHaveBeenCalledWith(
			{
				customType: CUSTOM_TYPE,
				content: framed(nextText(node("b"))),
				display: true,
			},
			{ triggerTurn: false },
		);
		expect(notes.at(-1)?.text).toBe("RoadRaven · Later marked next");
		expect(host.refresh).toHaveBeenCalledTimes(1);
	});

	test("a node no longer not-started is left alone", async () => {
		const { app, data, host, notes, actions } = await setup({
			getRoadmap: () =>
				ok({
					schema: {
						nodes: [
							{
								...tree()[0],
								children: [{ ...node("b"), status: "in-progress" }],
							},
						],
					},
					filePath: "/r.json",
					revision: 8,
				}),
		});
		expect(data.snap.nodes.some((n) => n.id === "b")).toBe(true);
		await actions.next("b");
		expect(requests(app, "updateNodes")).toHaveLength(0);
		expect(host.pi.sendMessage).not.toHaveBeenCalled();
		expect(notes.at(-1)?.text).toBe(goneToast(node("b")));
	});
});

describe("Show in app", () => {
	test("reveals the node", async () => {
		const { app, notes, actions } = await setup();
		await actions.goTo("u1");
		expect(requests(app, "revealNode").map((f) => f.params)).toEqual([
			{ nodeId: "u1" },
		]);
		expect(notes).toEqual([]);
	});

	test("an app without revealNode says to update it", async () => {
		const { notes, actions } = await setup({
			revealNode: () => fail("unknown_tool", "Unknown tool: revealNode"),
		});
		await actions.goTo("u1");
		expect(notes[0]?.text).toBe(
			revealFailure("Error (unknown_tool): Unknown tool: revealNode", true),
		);
	});
});
