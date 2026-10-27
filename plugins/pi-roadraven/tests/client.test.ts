import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type ClientError,
	connKindOf,
	createRoadRavenClient,
	type RoadRavenClient,
} from "../src/client";
import { APP_VERSION } from "../src/version";
import { type FakeApp, startFakeApp, writeSentinel } from "./fakeApp";

let app: FakeApp;
let client: RoadRavenClient | undefined;

const make = (opts: { now?: () => number; timeoutMs?: number } = {}) => {
	client = createRoadRavenClient({
		source: "pi-roadraven",
		install: "npm",
		sentinelPath: app.sentinelPath,
		...opts,
	});
	return client;
};

// Answer every request with `reply(frame)`; returns nothing for frames left unanswered.
const answer = (reply: (f: Record<string, unknown>) => unknown) => {
	app.onFrame = (f) => {
		if (f.type !== "request") return;
		const out = reply(f);
		if (out !== undefined) app.send({ type: "response", id: f.id, ...out });
	};
};

const failure = (p: Promise<unknown>) =>
	p.then(
		() => {
			throw new Error("expected a rejection");
		},
		(e: ClientError) => e,
	);

beforeEach(async () => {
	app = await startFakeApp();
});

afterEach(async () => {
	await client?.close();
	client = undefined;
	vi.useRealTimers();
	await app.stop();
});

describe("connecting", () => {
	it("a stale sentinel (dead pid) is offline without opening a socket", async () => {
		const dead = spawnSync(process.execPath, ["-e", ""]).pid;
		writeSentinel(app.sentinelPath, app.port, dead);
		const err = await failure(make().request("getOpenFile", {}));
		expect(err.code).toBe("app_not_running");
		expect(connKindOf(err)).toBe("offline");
		expect(client?.state()?.kind).toBe("offline");
		expect(app.connections()).toBe(0);
	});

	it("a missing sentinel is offline", async () => {
		const c = createRoadRavenClient({
			source: "pi-roadraven",
			install: "npm",
			sentinelPath: `${app.sentinelPath}.missing`,
		});
		client = c;
		const err = await failure(c.request("getOpenFile", {}));
		expect(connKindOf(err)).toBe("offline");
	});

	it("says hello with the app version, source and install before any request", async () => {
		answer(() => ({ result: { ok: true } }));
		const c = make();
		expect(c.state()).toBeNull();
		const p = c.request("getOpenFile", {});
		expect(c.state()?.kind).toBe("connecting");
		await p;
		expect(app.frames[0]).toEqual({
			type: "hello",
			source: "pi-roadraven",
			version: APP_VERSION,
			install: "npm",
		});
		expect(app.frames[1]).toMatchObject({
			type: "request",
			method: "getOpenFile",
			params: {},
		});
		expect(c.state()).toBeNull();
	});
});

describe("requests", () => {
	it("correlates two concurrent requests answered out of order", async () => {
		const held: Record<string, unknown>[] = [];
		app.onFrame = (f) => {
			if (f.type !== "request") return;
			held.push(f);
			if (held.length < 2) return;
			for (const r of [...held].reverse())
				app.send({ type: "response", id: r.id, result: r.method });
		};
		const c = make();
		const [a, b] = await Promise.all([
			c.request("getOpenFile", {}),
			c.request("getStatusConfig", {}),
		]);
		expect([a, b]).toEqual(["getOpenFile", "getStatusConfig"]);
		expect(app.connections()).toBe(1);
	});

	it("an error response rejects with its code, hint and data, mapped to a kind", async () => {
		answer(() => ({
			error: {
				code: "no_file_loaded",
				message: "No roadmap is open.",
				hint: "Open one.",
				data: { x: 1 },
			},
		}));
		const c = make();
		const err = await failure(c.request("getRoadmap", {}));
		expect(err).toBeInstanceOf(Error);
		expect(err.message).toBe("No roadmap is open.");
		expect(err).toMatchObject({
			code: "no_file_loaded",
			hint: "Open one.",
			data: { x: 1 },
		});
		expect(connKindOf(err)).toBe("noFile");
		expect(c.state()).toEqual({
			kind: "noFile",
			detail: "No roadmap is open.",
		});
	});

	it("maps the other codes to the HUD's kinds", () => {
		const e = (code?: string) => Object.assign(new Error("m"), { code });
		expect(connKindOf(e("result_too_large"))).toBe("tooLarge");
		expect(connKindOf(e("app_not_running"))).toBe("offline");
		expect(connKindOf(e("internal_error"))).toBe("other");
		expect(connKindOf(e())).toBe("other");
	});

	it("a request without a reply times out and leaves no timer", async () => {
		let n = 0;
		answer(() => (n++ === 0 ? { result: 1 } : undefined));
		const c = make({ timeoutMs: 1000 });
		await c.request("getOpenFile", {}); // connected
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const p = failure(c.request("getOpenFile", {}));
		await vi.waitFor(() => expect(app.frames.length).toBe(3));
		expect(vi.getTimerCount()).toBe(1);
		vi.advanceTimersByTime(1000);
		const err = await p;
		expect(err.message).toMatch(/timed out: getOpenFile/);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("a reply clears its timer", async () => {
		answer(() => ({ result: 1 }));
		const c = make();
		await c.request("getOpenFile", {});
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		await c.request("getOpenFile", {});
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe("drops and redials", () => {
	it("a drop rejects pending requests and the next request reconnects", async () => {
		app.onFrame = (f) => {
			if (f.type === "request") app.drop();
		};
		const c = make();
		const err = await failure(c.request("getOpenFile", {}));
		expect(err.message).toMatch(/disconnected/);
		answer(() => ({ result: "back" }));
		await expect(c.request("getOpenFile", {})).resolves.toBe("back");
		expect(app.connections()).toBe(2);
		expect(app.frames.filter((f) => f.type === "hello")).toHaveLength(2);
	});

	it("after a failed dial it does not dial again within the backoff window", async () => {
		const dead = spawnSync(process.execPath, ["-e", ""]).pid;
		let t = 1_000_000;
		const c = make({ now: () => t });
		writeSentinel(app.sentinelPath, app.port, dead);
		await failure(c.request("getOpenFile", {}));
		answer(() => ({ result: "up" }));
		writeSentinel(app.sentinelPath, app.port, process.pid);
		t += 1000;
		const early = await failure(c.request("getOpenFile", {}));
		expect(connKindOf(early)).toBe("offline");
		expect(app.connections()).toBe(0);
		t += 10_000;
		await expect(c.request("getOpenFile", {})).resolves.toBe("up");
		expect(app.connections()).toBe(1);
	});
});

describe("close", () => {
	it("is idempotent and rejects pending requests", async () => {
		answer(() => undefined);
		const c = make();
		const p = failure(c.request("getOpenFile", {}));
		await vi.waitFor(() => expect(app.frames.length).toBe(2));
		await c.close();
		await c.close();
		expect((await p).message).toMatch(/closed/);
		await expect(c.request("getOpenFile", {})).rejects.toThrow(/closed/);
	});
});

describe("readRoadmap", () => {
	it("drops notes and timestamps, stubs completed subtrees and keeps open descendants", async () => {
		const n = (
			id: string,
			status: string,
			children?: unknown[],
			extra = {},
		) => ({
			id,
			title: id.toUpperCase(),
			status,
			notes: `${id} notes`,
			createdAt: "c",
			updatedAt: "u",
			metadata: { priority: "next" },
			...(children ? { children } : {}),
			...extra,
		});
		const tree = [
			n("root", "in-progress", [
				n("done", "completed", [n("done-a", "completed")], { type: "phase" }),
				n("mixed", "completed", [n("open", "not-started")]),
			]),
		];
		answer((f) =>
			f.method === "getRoadmap"
				? {
						result: {
							schema: { title: "Doc", version: "1", nodes: tree },
							filePath: "C:/x.roadmap.json",
							isUntitled: false,
							revision: 7,
						},
					}
				: undefined,
		);
		const c = make();
		const r = await c.readRoadmap();
		expect(app.frames[1]).toMatchObject({ method: "getRoadmap", params: {} });
		expect(r.title).toBe("Doc");
		expect(r.filePath).toBe("C:/x.roadmap.json");
		expect(r.revision).toBe(7);
		const [root] = r.nodes;
		expect(root).toMatchObject({ id: "root", metadata: { priority: "next" } });
		expect(root).not.toHaveProperty("notes");
		expect(root).not.toHaveProperty("createdAt");
		expect(root.children?.[0]).toEqual({
			id: "done",
			title: "DONE",
			status: "completed",
			type: "phase",
			childCount: 1,
		});
		const mixed = root.children?.[1];
		expect(mixed?.children?.[0]).toMatchObject({ id: "open", title: "OPEN" });
		expect(mixed?.children?.[0]).not.toHaveProperty("notes");
	});
});
