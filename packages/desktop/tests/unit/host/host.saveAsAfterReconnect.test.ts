// The browser-mode host, from source: a tab types a note while the link is
// down and saves under a new name after it is back. The host takes a save's
// content only from a connection that has shown it holds the host's revision
// (documentHost.ts adoptFromSave), so what the file holds depends on what
// the tab does first on the new connection.
import { readFileSync } from "node:fs";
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

import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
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
const peers: Peer[] = [];

const onDisk = (path: string) => JSON.parse(readFileSync(path, "utf-8"));

async function open(url: string, options?: { origin: string }): Promise<Peer> {
	const peer = await connect(url, options);
	peers.push(peer);
	return peer;
}

/** A tab's connection: /rpc with the token, then browser.hello. */
async function tabConnection(): Promise<{ peer: Peer; snapshot: DocSnapshot }> {
	const token = new URL(host.browserUrl).searchParams.get("t");
	const peer = await open(`ws://127.0.0.1:${host.port}/rpc?t=${token}`, {
		origin: `http://127.0.0.1:${host.port}`,
	});
	const hello = await peer.call("browser.hello");
	return { peer, snapshot: hello.snapshot };
}

/** Save As from a tab; its path dialog answers `target`. */
async function saveAsFromTab(
	peer: Peer,
	schema: RoadmapSchema,
	target: string,
) {
	const mark = peer.frames.length;
	const saving = peer.call("saveFileAs", {
		schema,
		defaultPath: sandbox.workspace,
		defaultName: "roadmap.json",
	});
	const pick = await peer.next((f) => f.method === "browser.pickPath", mark);
	peer.send({ type: "response", id: pick.id, result: { path: target } });
	return saving;
}

const noteOf = (schema: RoadmapSchema) => schema.nodes[0].children?.[0].notes;

/** The tab's copy of the host's roadmap with a note typed into it. */
function withNote(schema: RoadmapSchema | null): RoadmapSchema {
	const copy = structuredClone(schema) as RoadmapSchema;
	const child = copy.nodes[0].children?.[0];
	if (child) child.notes = "typed offline";
	return copy;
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
	// A saved roadmap with one child, made by an agent.
	const agent = await open(onDisk(getSentinelPath()).url);
	agent.send({ type: "hello", source: "claude-code", version: "0.9.5" });
	const created = await agent.call("createRoadmap", { title: "Plan" });
	await agent.call("createNode", {
		parentId: created.schema.nodes[0].id,
		title: "First",
	});
	await agent.call("saveFileAs", {
		path: join(sandbox.workspace, "roadmap.json"),
	});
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

describe("Save As from a tab after its link came back", () => {
	it("writes the note once the new connection has sent it as an edit", async () => {
		const before = await tabConnection();
		await before.peer.close();
		// The link is back: hello, then the unsent note as an edit, then the save.
		const { peer, snapshot } = await tabConnection();
		const mine = withNote(snapshot.schema);
		const synced = await peer.call("browser.docSync", {
			docKey: snapshot.docKey,
			baseRevision: snapshot.revision,
			schema: mine,
		});
		expect(synced).toMatchObject({ ok: true });
		const target = join(sandbox.workspace, "copy.json");
		const saved = await saveAsFromTab(peer, mine, target);
		expect(saved).toMatchObject({ filePath: target });
		expect(noteOf(onDisk(target))).toBe("typed offline");
		// Another tab that connects now is given the note too.
		const other = await tabConnection();
		expect(noteOf(other.snapshot.schema as RoadmapSchema)).toBe(
			"typed offline",
		);
	});

	it("writes its own copy when the new connection has shown no revision", async () => {
		const before = await tabConnection();
		await before.peer.close();
		const { peer, snapshot } = await tabConnection();
		// The save that waited for the link, sent with the note unacknowledged:
		// the host cannot tell this copy from one that is behind, and does not
		// take it. This is why the tab holds such a save back (documentGate.ts).
		const target = join(sandbox.workspace, "copy.json");
		const saved = await saveAsFromTab(peer, withNote(snapshot.schema), target);
		expect(saved).toMatchObject({ filePath: target });
		expect(noteOf(onDisk(target))).toBeUndefined();
	});
});
