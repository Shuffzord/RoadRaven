// The browser-mode host, from source: an untitled roadmap with work in it
// that is in no file (an agent made it). A tab may not replace it with New,
// Close, Open or a document of its own unless it says, for the revision it
// saw, that the work may go.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electrobun/view", () => import("../../../src/host/electroview"));
vi.mock(
	"../../../src/bun/platform/dialogs",
	() => import("../../../src/host/platform/dialogs"),
);
vi.mock(
	"../../../src/bun/platform/window",
	() => import("../../../src/host/platform/window"),
);
vi.mock(
	"../../../src/bun/platform/shell",
	() => import("../../../src/host/platform/shell"),
);

import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import { resetRefMap } from "../../../src/bun/refMap";
import { __resetSaveFileModuleForTests as resetSaveFile } from "../../../src/bun/saveFile";
import { getSentinelPath } from "../../../src/bun/sentinel";
import { type HostHandle, startHost } from "../../../src/host/index";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { resetStore } from "../../helpers/resetStore";
import { connect, makeSandbox, type Peer, type Sandbox } from "./hostHarness";

let sandbox: Sandbox;
let host: HostHandle;
let agent: Peer;
const peers: Peer[] = [];

async function open(url: string, options?: { origin: string }): Promise<Peer> {
	const peer = await connect(url, options);
	peers.push(peer);
	return peer;
}

async function tab(): Promise<{ peer: Peer; snapshot: DocSnapshot }> {
	const token = new URL(host.browserUrl).searchParams.get("t");
	const peer = await open(`ws://127.0.0.1:${host.port}/rpc?t=${token}`, {
		origin: `http://127.0.0.1:${host.port}`,
	});
	const hello = await peer.call("browser.hello");
	return { peer, snapshot: hello.snapshot };
}

/** The newest snapshot the tab was sent that `matches`. */
function snapshotWhere(
	peer: Peer,
	matches: (snapshot: DocSnapshot) => boolean,
): Promise<DocSnapshot> {
	return peer
		.next(
			(f) => f.name === "browser.snapshot" && matches(f.payload as DocSnapshot),
		)
		.then((frame) => frame.payload as DocSnapshot);
}

/** An untitled roadmap with a node an agent added: work that is in no file. */
async function agentWork(): Promise<number> {
	const created = await agent.call("createRoadmap", { title: "Agent plan" });
	await agent.call("createNode", {
		parentId: created.schema.nodes[0].id,
		title: "Agent's node",
	});
	return (await agent.call("getRoadmap")).revision;
}

async function agentTitles(): Promise<string[]> {
	const { schema } = await agent.call("getRoadmap");
	return (schema.nodes[0].children ?? []).map(
		(n: { title: string }) => n.title,
	);
}

beforeEach(async () => {
	sandbox = makeSandbox();
	host = await startHost({
		webDir: sandbox.webDir,
		workspaceDir: sandbox.workspace,
		version: "0.9.5",
		port: 0,
		userSpecifiedPort: true,
		log: () => undefined,
	});
	agent = await open(JSON.parse(readFileSync(getSentinelPath(), "utf-8")).url);
	agent.send({ type: "hello", source: "claude-code", version: "0.9.5" });
});

afterEach(async () => {
	await Promise.all(peers.splice(0).map((peer) => peer.close()));
	await host?.stop();
	resetStore();
	useEventLogStore.setState({ rows: [] });
	resetSaveFile();
	resetRefMap();
	vi.unstubAllEnvs();
	await sandbox.remove();
});

describe("an untitled roadmap with an agent's unsaved work", () => {
	it("is marked unsaved for a tab that is attached and for one that connects", async () => {
		const attached = await tab();
		expect(attached.snapshot.unsaved).toBe(false);
		const revision = await agentWork();
		const seen = await snapshotWhere(
			attached.peer,
			(s) => s.revision === revision,
		);
		expect(seen).toMatchObject({ isUntitled: true, unsaved: true });
		const connected = await tab();
		expect(connected.snapshot).toMatchObject({ revision, unsaved: true });
	});

	it("stays when a tab asks for New, Close or Open without discarding it", async () => {
		await agentWork();
		const { peer } = await tab();
		const other = join(sandbox.workspace, "other.json");
		writeFileSync(
			other,
			JSON.stringify({
				version: "1.0",
				title: "Other",
				nodes: [{ id: "o", title: "Other root", status: "not-started" }],
			}),
		);
		for (const method of ["newFile", "closeFile"]) {
			const refused = await peer.request(method, {});
			expect(refused.error).toMatchObject({ code: "unsaved_work" });
			expect(refused.error?.message).toContain("in no file");
		}
		const opened = await peer.call("loadFile", { path: other });
		expect(opened.data).toBeNull();
		expect(opened.errors[0]).toMatchObject({ code: "unsaved_work" });
		expect(await agentTitles()).toEqual(["Agent's node"]);
	});

	it("stays when the discard is for a revision the agent has moved past", async () => {
		const revision = await agentWork();
		const { peer } = await tab();
		// The user was asked at `revision`; the agent wrote once more since.
		const { schema } = await agent.call("getRoadmap");
		await agent.call("createNode", {
			parentId: schema.nodes[0].id,
			title: "Written meanwhile",
		});
		const refused = await peer.request("newFile", {
			_discard: { revision },
		});
		expect(refused.error).toMatchObject({ code: "unsaved_work" });
		expect(refused.error?.message).toContain("changed");
		expect(await agentTitles()).toEqual(["Agent's node", "Written meanwhile"]);
		// The tab is sent the roadmap as it is now, marked unsaved.
		const now = await snapshotWhere(peer, (s) => s.revision > revision);
		expect(now.unsaved).toBe(true);
	});

	it("goes when the tab discards the revision it is at", async () => {
		const revision = await agentWork();
		const { peer } = await tab();
		const fresh = await peer.call("newFile", { _discard: { revision } });
		expect(fresh.data.title).not.toBe("Agent plan");
		expect((await agent.call("getRoadmap")).schema.title).toBe(
			fresh.data.title,
		);
	});

	it("is not replaced by a tab's own document sent as an edit", async () => {
		const revision = await agentWork();
		const { peer } = await tab();
		const sample = {
			version: "1.0",
			title: "Sample",
			nodes: [{ id: "sample-root", title: "Sample", status: "not-started" }],
		};
		// Under its own key, and under the key of the roadmap it would replace.
		const { snapshot } = await tab();
		for (const docKey of ["untitled:sample-root", snapshot.docKey]) {
			const result = await peer.call("browser.docSync", {
				docKey,
				baseRevision: revision,
				schema: sample,
			});
			expect(result).toEqual({ ok: false, reason: "doc_changed" });
		}
		expect(await agentTitles()).toEqual(["Agent's node"]);
		// An edit of the roadmap itself is taken as before.
		const edited = structuredClone(snapshot.schema);
		if (edited) edited.title = "Renamed in a tab";
		await expect(
			peer.call("browser.docSync", {
				docKey: snapshot.docKey,
				baseRevision: revision,
				schema: edited,
			}),
		).resolves.toMatchObject({ ok: true });
	});
});

describe("a roadmap with nothing to lose", () => {
	it("is replaced without a discard: a new untitled one, and a saved file", async () => {
		const { peer } = await tab();
		const first = await peer.call("newFile", {});
		expect(first._sync.docKey).toContain("untitled:");
		// Untouched: nothing is in it that is in no file.
		await peer.call("newFile", {});
		await agentWork();
		const path = join(sandbox.workspace, "saved.json");
		await agent.call("saveFileAs", { path });
		const saved = await tab();
		expect(saved.snapshot).toMatchObject({ filePath: path, unsaved: false });
		await expect(saved.peer.call("closeFile", {})).resolves.toMatchObject({
			ok: true,
		});
	});
});
