import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uatToast } from "@roadraven/hud-core/plan";
import {
	describeAction,
	flatten,
	type RawNode,
	roadmapTitle,
	uatQueries,
} from "@roadraven/hud-core/roadmap";
import { AMBER, type ThemeFile, toPalette } from "@roadraven/hud-core/theme";
import type { HudError } from "@roadraven/hud-core/types";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createThemeReader, FOLLOW_APP } from "../src/appTheme";
import {
	type ClientError,
	connKindOf,
	createRoadRavenClient,
	type Roadmap,
	type RoadRavenClient,
} from "../src/client";
import { loadPalette } from "../src/demo";
import {
	BACKOFF_AFTER_MS,
	createLive,
	type Live,
	liveData,
	POLL_MS,
	SLOW_POLL_MS,
	STARTING_MS,
	statusLine,
} from "../src/live";
import { statusText } from "../src/pane";
import { type FakeApp, startFakeApp } from "./fakeApp";

const RR_STATUS = "mcp__roadraven__updateNodeStatus";

const tree = (over: Record<string, string> = {}): RawNode[] => [
	{
		id: "root",
		title: "Pi plan",
		status: "in-progress",
		children: [
			{ id: "a", title: "Build", status: over.a ?? "in-progress" },
			{
				id: "u1",
				title: "Check one",
				type: "uat",
				status: over.u1 ?? "in-progress",
			},
			{
				id: "u2",
				title: "Check two",
				type: "uat",
				status: over.u2 ?? "in-progress",
			},
			{ id: "b", title: "Later", status: over.b ?? "not-started" },
		],
	},
];

const NOTES: Record<string, string> = { u1: "Run it and look" };

const offline = (): ClientError =>
	Object.assign(new Error("RoadRaven is not running (no event-api.json)."), {
		code: "app_not_running",
	});

function fakeClient() {
	let last: HudError | null = null;
	const c = {
		roadmap: {
			nodes: tree(),
			title: "Doc",
			filePath: "/r.json",
			revision: 1,
		} as Roadmap,
		fail: null as ClientError | null,
		notesFail: false,
		reads: 0,
		finds: [] as unknown[],
		closed: 0,
		async readRoadmap() {
			c.reads++;
			if (c.fail) {
				last = { kind: connKindOf(c.fail), detail: c.fail.message };
				throw c.fail;
			}
			last = null;
			return structuredClone(c.roadmap);
		},
		async request(_method: string, params?: Record<string, unknown>) {
			c.finds.push(params);
			if (c.notesFail) throw new Error("findNodes failed");
			const nodes = Object.entries(NOTES).map(([id, notes]) => ({
				node: { id, title: id, status: "in-progress", notes },
			}));
			return { nodes };
		},
		state: () => last,
		async close() {
			c.closed++;
		},
	};
	return c;
}

function makeHost() {
	const data = liveData();
	const h = {
		data,
		notes: [] as string[],
		opens: 0,
		host: {
			apply: (fn: (d: typeof data) => void) => fn(data),
			notify: (text: string) => h.notes.push(text),
			open: () => {
				h.opens++;
			},
		},
	};
	return h;
}

let live: Live | undefined;
let app: FakeApp | undefined;

afterEach(async () => {
	await live?.stop();
	live = undefined;
	await app?.stop();
	app = undefined;
	vi.useRealTimers();
});

function startFake(c = fakeClient()) {
	vi.useFakeTimers();
	const h = makeHost();
	live = createLive({
		client: c as unknown as RoadRavenClient,
		host: h.host,
	});
	return { c, h, started: live.start() };
}

const ids = (h: ReturnType<typeof makeHost>) =>
	h.data.snap.nodes.map((n) => n.id);

describe("live loop against the app", () => {
	test("starting fills the pane with the open roadmap's nodes and title", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		app = await startFakeApp();
		const fake = app;
		fake.onFrame = (f) => {
			if (f.type !== "request") return;
			const result =
				f.method === "getRoadmap"
					? {
							schema: { title: "Doc", nodes: tree() },
							filePath: "/r.json",
							revision: 3,
						}
					: { nodes: [{ node: { id: "u1", notes: NOTES.u1 } }] };
			fake.send({ type: "response", id: f.id, result });
		};
		const client = createRoadRavenClient({
			source: "pi-roadraven",
			sentinelPath: app.sentinelPath,
		});
		const h = makeHost();
		live = createLive({ client, host: h.host });
		await live.start();
		expect(ids(h)).toEqual(flatten(tree()).map((n) => n.id));
		expect(h.data.snap.title).toBe(roadmapTitle(tree(), "Doc"));
		expect(h.data.snap.nodes.find((n) => n.id === "u1")?.notes).toBe(NOTES.u1);
		expect(h.data.error).toBeNull();
	});
});

describe("polling", () => {
	test("an unchanged filePath@revision skips the redraw; a new revision redraws", async () => {
		const { c, h, started } = startFake();
		await started;
		const before = h.data.snap;
		c.roadmap.nodes = tree({ a: "blocked" });
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(c.reads).toBe(2);
		expect(h.data.snap).toBe(before);
		c.roadmap.revision = 2;
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(h.data.snap.nodes.find((n) => n.id === "a")?.status).toBe("blocked");
	});

	test("a new revision keeps the user's state and drops decisions for items no longer ready", async () => {
		const { c, h, started } = startFake();
		await started;
		h.data.decided = { u1: "pass", u2: "fail" };
		h.data.itemText = { u1: "fine", u2: "broken" };
		h.data.backlogOpen = true;
		h.data.noteText = "note";
		c.roadmap = { ...c.roadmap, nodes: tree({ u2: "completed" }), revision: 2 };
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(h.data.decided).toEqual({ u1: "pass" });
		expect(h.data.itemText).toEqual({ u1: "fine" });
		expect(h.data.backlogOpen).toBe(true);
		expect(h.data.noteText).toBe("note");
	});

	test("UAT notes come from findNodes per uatQueries; a failed fetch keeps the tree and retries", async () => {
		const c = fakeClient();
		c.notesFail = true;
		const { h, started } = startFake(c);
		await started;
		expect(ids(h)).toEqual(flatten(tree()).map((n) => n.id));
		expect(h.data.snap.nodes.find((n) => n.id === "u1")?.notes).toBeUndefined();
		c.notesFail = false;
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(c.finds.at(-1)).toEqual(uatQueries(flatten(tree()))[0]);
		expect(h.data.snap.nodes.find((n) => n.id === "u1")?.notes).toBe(NOTES.u1);
	});

	test("errors show as connecting within the start grace, then as their own kind", async () => {
		const c = fakeClient();
		c.fail = offline();
		const { h, started } = startFake(c);
		await started;
		expect(h.data.error?.kind).toBe("connecting");
		await vi.advanceTimersByTimeAsync(STARTING_MS + POLL_MS);
		expect(h.data.error).toEqual({
			kind: "offline",
			detail: offline().message,
		});
		expect(statusLine(h.data)).toBeUndefined();
	});

	test("a steady answer (no file) is shown at once, even within the grace", async () => {
		const c = fakeClient();
		c.fail = Object.assign(new Error("no roadmap"), { code: "no_file_loaded" });
		const { h, started } = startFake(c);
		await started;
		expect(h.data.error?.kind).toBe("noFile");
	});

	test("after a minute unreachable it asks every 30 s; Retry asks at once", async () => {
		const c = fakeClient();
		c.fail = offline();
		const { started } = startFake(c);
		await started;
		await vi.advanceTimersByTimeAsync(BACKOFF_AFTER_MS);
		const reads = c.reads;
		expect(reads).toBe(BACKOFF_AFTER_MS / POLL_MS + 1);
		await vi.advanceTimersByTimeAsync(SLOW_POLL_MS - POLL_MS / 2);
		expect(c.reads).toBe(reads);
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(c.reads).toBe(reads + 1);
		await live?.retry();
		expect(c.reads).toBe(reads + 2);
	});

	test("coming back online clears the error and redraws", async () => {
		const c = fakeClient();
		c.fail = offline();
		const { h, started } = startFake(c);
		await started;
		c.fail = null;
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(h.data.error).toBeNull();
		expect(statusLine(h.data)).toBe(statusText(h.data));
		expect(h.data.snap.nodes.length).toBeGreaterThan(0);
	});
});

describe("auto-open and toasts", () => {
	test("opens once when a roadmap first answers, never before", async () => {
		const c = fakeClient();
		c.fail = offline();
		const { h, started } = startFake(c);
		await started;
		expect(h.opens).toBe(0);
		c.fail = null;
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(h.opens).toBe(1);
		c.fail = offline();
		await vi.advanceTimersByTimeAsync(POLL_MS);
		c.fail = null;
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(h.opens).toBe(1);
	});

	test("newly ready UAT items toast once per batch", async () => {
		const { c, h, started } = startFake();
		await started;
		const nodes = flatten(tree());
		const ready = nodes.filter((n) => n.id === "u1" || n.id === "u2");
		expect(h.notes).toEqual([uatToast(ready)]);
		c.roadmap = {
			...c.roadmap,
			nodes: tree({ b: "in-progress" }),
			revision: 2,
		};
		await vi.advanceTimersByTimeAsync(POLL_MS);
		expect(h.notes).toHaveLength(1);
		c.roadmap = { ...c.roadmap, nodes: tree({ u2: "blocked" }), revision: 3 };
		await vi.advanceTimersByTimeAsync(POLL_MS);
		c.roadmap = { ...c.roadmap, nodes: tree(), revision: 4 };
		await vi.advanceTimersByTimeAsync(POLL_MS);
		const u2 = flatten(tree()).filter((n) => n.id === "u2");
		expect(h.notes).toEqual([uatToast(ready), uatToast(u2)]);
	});

	test("the status line counts active, awaiting and UAT", async () => {
		const { h, started } = startFake();
		await started;
		expect(statusLine(h.data)).toBe(statusText(h.data));
		expect(statusLine(h.data)).toMatch(/ 2 UAT$/);
	});
});

describe("attribution", () => {
	test("an in-progress status call links the node to the main session; completion prunes it", async () => {
		const { c, h, started } = startFake();
		await started;
		const args = { nodeId: "b", status: "in-progress" };
		live?.toolStart(RR_STATUS, args);
		expect(h.data.owner).toEqual({ b: "main" });
		expect(h.data.act.main).toBe(describeAction({ tool: RR_STATUS, ...args }));
		live?.toolStart("bash", { command: "ls", nodeId: "a" });
		live?.toolStart("mcp__roadraven__getNode", { nodeId: "a" });
		expect(h.data.owner).toEqual({ b: "main" });
		c.roadmap = { ...c.roadmap, nodes: tree({ b: "completed" }), revision: 2 };
		const reads = c.reads;
		await live?.toolEnd(RR_STATUS);
		expect(c.reads).toBe(reads + 1);
		expect(h.data.owner).toEqual({});
	});

	test("updateNodes links each node set in progress", async () => {
		const { h, started } = startFake();
		await started;
		live?.toolStart("mcp__roadraven__updateNodes", {
			updates: [
				{ nodeId: "a", status: "in-progress" },
				{ nodeId: "b", notes: "x" },
			],
		});
		expect(h.data.owner).toEqual({ a: "main" });
	});
});

describe("shutdown", () => {
	test("stop clears every timer and closes the client once", async () => {
		const { c, started } = startFake();
		await started;
		expect(vi.getTimerCount()).toBeGreaterThan(0);
		await live?.stop();
		await live?.stop();
		expect(vi.getTimerCount()).toBe(0);
		expect(c.closed).toBe(1);
	});
});

describe("follow-app theme", () => {
	let dir = "";
	afterEach(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
		dir = "";
	});

	const theme = (name: string, accent: string): ThemeFile => ({
		meta: { name },
		colors: { "bg-panel": "#101010", accent },
	});

	const write = (path: string, value: unknown, at: number) => {
		writeFileSync(path, JSON.stringify(value));
		utimesSync(path, at, at);
	};

	test("reads the app's theme id and its themes file, then bundled copies, then AMBER", () => {
		dir = mkdtempSync(join(tmpdir(), "rr-pi-theme-"));
		mkdirSync(join(dir, "themes"));
		const custom = theme("Custom", "#00ff00");
		write(join(dir, "themes", "custom.json"), custom, 1000);
		write(join(dir, "settings.json"), { theme: "custom" }, 1000);
		const read = createThemeReader(FOLLOW_APP, dir);
		const first = read();
		expect(first).toEqual(toPalette(custom));
		expect(read()).toBe(first);
		write(join(dir, "settings.json"), { theme: "moss" }, 2000);
		expect(read()).toEqual(loadPalette("moss"));
		write(join(dir, "settings.json"), { theme: "nope" }, 3000);
		expect(read()).toBe(AMBER);
	});

	test("an explicit name ignores the app's settings", () => {
		dir = mkdtempSync(join(tmpdir(), "rr-pi-theme-"));
		write(join(dir, "settings.json"), { theme: "moss" }, 1000);
		expect(createThemeReader("slate", dir)()).toEqual(loadPalette("slate"));
	});
});
