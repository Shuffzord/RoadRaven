// When the browser opens by itself: on the first tool call an agent makes,
// whichever MCP server process sends it. The host decides, because only the
// host sees every agent connection; a second MCP server is a plain client
// and has no host of its own to ask.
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
vi.mock("../../../src/host/openBrowser", () => ({
	openInDefaultApp: vi.fn(() => ({ ok: true })),
}));

import { readFileSync } from "node:fs";
import { resetRefMap } from "../../../src/bun/refMap";
import { __resetSaveFileModuleForTests as resetSaveFile } from "../../../src/bun/saveFile";
import { getSentinelPath } from "../../../src/bun/sentinel";
import {
	firstToolOpener,
	TAB_RECONNECT_GRACE_MS,
} from "../../../src/host/firstToolBrowser";
import { type HostHandle, startHost } from "../../../src/host/index";
import { openInDefaultApp } from "../../../src/host/openBrowser";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { resetStore } from "../../helpers/resetStore";
import { connect, makeSandbox, type Peer, type Sandbox } from "./hostHarness";

describe("firstToolOpener", () => {
	const startedLongAgo = () => Date.now() - 60_000;
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("opens the browser on the first call and only then", () => {
		const open = vi.fn();
		const offer = firstToolOpener(true, () => 0, open, startedLongAgo());
		offer.onToolCall();
		offer.onToolCall();
		expect(open).toHaveBeenCalledTimes(1);
	});

	it("does nothing when the embedder did not ask for it (no-open, CI, no display, `serve`)", () => {
		const open = vi.fn();
		firstToolOpener(false, () => 0, open, startedLongAgo()).onToolCall();
		expect(open).not.toHaveBeenCalled();
	});

	it("does not open a tab when one is connected, now or later", () => {
		const open = vi.fn();
		let tabs = 1;
		const offer = firstToolOpener(true, () => tabs, open, startedLongAgo());
		offer.onToolCall();
		tabs = 0;
		offer.onToolCall();
		expect(open).not.toHaveBeenCalled();
	});

	it("gives a tab left open earlier time to reconnect to a host that just started", () => {
		const open = vi.fn();
		firstToolOpener(true, () => 0, open, Date.now() - 1_000).onToolCall();
		expect(open).not.toHaveBeenCalled();
		vi.advanceTimersByTime(TAB_RECONNECT_GRACE_MS);
		expect(open).toHaveBeenCalledTimes(1);
	});

	it("opens no second tab when the earlier one reconnects in that time", () => {
		const open = vi.fn();
		let tabs = 0;
		firstToolOpener(true, () => tabs, open, Date.now() - 1_000).onToolCall();
		tabs = 1;
		vi.advanceTimersByTime(TAB_RECONNECT_GRACE_MS);
		expect(open).not.toHaveBeenCalled();
	});

	it("opens nothing after the host has stopped", () => {
		const open = vi.fn();
		const offer = firstToolOpener(true, () => 0, open, Date.now() - 1_000);
		offer.onToolCall();
		offer.cancel();
		vi.advanceTimersByTime(TAB_RECONNECT_GRACE_MS);
		expect(open).not.toHaveBeenCalled();
	});
});

describe("a host asked to open the browser on the first tool call", () => {
	const VERSION = "0.9.5";
	let sandbox: Sandbox;
	let host: HostHandle | null = null;
	const peers: Peer[] = [];

	async function start(openBrowserOnFirstTool: boolean) {
		host = await startHost({
			webDir: sandbox.webDir,
			workspaceDir: sandbox.workspace,
			version: VERSION,
			port: 0,
			userSpecifiedPort: true,
			openBrowserOnFirstTool,
			log: () => undefined,
		});
		// Up for a minute: past the time a tab left open would need to reconnect.
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 60_000);
		return host;
	}

	/** An MCP server process's connection: each is one more client. */
	async function mcpServer(): Promise<Peer> {
		const sentinel = JSON.parse(readFileSync(getSentinelPath(), "utf-8"));
		const peer = await connect(sentinel.url);
		peer.send({ type: "hello", source: "claude-code", version: VERSION });
		peers.push(peer);
		return peer;
	}

	beforeEach(() => {
		vi.mocked(openInDefaultApp).mockClear();
		sandbox = makeSandbox();
	});
	afterEach(async () => {
		vi.useRealTimers();
		await Promise.all(peers.splice(0).map((peer) => peer.close()));
		await host?.stop();
		host = null;
		resetStore();
		useEventLogStore.setState({ rows: [] });
		resetSaveFile();
		resetRefMap();
		vi.unstubAllEnvs();
		await sandbox.remove();
	});

	it("opens it for the first call of a SECOND MCP server, which has no host of its own", async () => {
		const running = await start(true);
		// A hosts and has called nothing yet; B is only connected to it.
		await mcpServer();
		const b = await mcpServer();
		expect(openInDefaultApp).not.toHaveBeenCalled();

		await b.call("createRoadmap", { title: "From the second agent" });

		expect(openInDefaultApp).toHaveBeenCalledTimes(1);
		expect(openInDefaultApp).toHaveBeenCalledWith(running.browserUrl);
	});

	it("opens it once, whoever calls next", async () => {
		await start(true);
		const a = await mcpServer();
		const b = await mcpServer();
		await a.call("getOpenFile");
		await b.call("getOpenFile");
		await a.call("getOpenFile");
		expect(openInDefaultApp).toHaveBeenCalledTimes(1);
	});

	it("never opens it when not asked to", async () => {
		await start(false);
		const a = await mcpServer();
		await a.call("createRoadmap", { title: "Quiet" });
		expect(openInDefaultApp).not.toHaveBeenCalled();
	});
});
