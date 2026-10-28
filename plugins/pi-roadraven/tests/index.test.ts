import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { brief } from "@roadraven/hud-core/plan";
import { describeAction, flatten } from "@roadraven/hud-core/roadmap";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createRoadRavenClient } from "../src/client";
import { demoData, loadPalette } from "../src/demo";
import extension, { MCP_SERVER } from "../src/index";
import { createLive } from "../src/live";
import { MAIN, type PaneActions, RoadRavenPane } from "../src/pane";
import { MCP_PIN } from "../src/version";
import { answer, type FakeApp, startFakeApp } from "./fakeApp";

// Every process the extension starts is a silent fake that never exits on its own.
vi.mock("node:child_process", async (importOriginal) => {
	const real = await importOriginal<typeof import("node:child_process")>();
	return {
		...real,
		spawn: vi.fn(() =>
			Object.assign(new EventEmitter(), {
				pid: 4242,
				stdout: new PassThrough(),
				stderr: new PassThrough(),
			}),
		),
		spawnSync: vi.fn(),
	};
});

vi.mock("../src/client", async (importOriginal) => {
	const real = await importOriginal<typeof import("../src/client")>();
	return { ...real, createRoadRavenClient: vi.fn(real.createRoadRavenClient) };
});

type Handler = (e: unknown, ctx: ExtensionContext) => Promise<unknown>;

// Pi's extension API, recording what the extension registers and sends.
function fakePi(flags: Record<string, unknown> = {}) {
	const handlers: Record<string, Handler[]> = {};
	const pi = {
		handlers,
		registerFlag: vi.fn(),
		getFlag: (name: string) => flags[name],
		on: (event: string, h: Handler) => {
			handlers[event] = [...(handlers[event] ?? []), h];
		},
		registerShortcut: vi.fn(),
		registerCommand: vi.fn(),
		registerMcpServer: vi.fn(),
		sendUserMessage: vi.fn(),
		sendMessage: vi.fn(),
	};
	return pi;
}

const tui = { requestRender: vi.fn() } as unknown as TUI;
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping colour escapes is the point
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

// A TUI session whose overlay builds the pane at once and hands it back.
function fakeCtx() {
	const shown: { pane?: RoadRavenPane } = {};
	const ctx = {
		mode: "tui",
		isIdle: () => true,
		ui: {
			notify: vi.fn(),
			setStatus: vi.fn(),
			setWorkingMessage: vi.fn(),
			setWidget: vi.fn(),
			input: vi.fn(),
			custom: (
				factory: (...a: unknown[]) => RoadRavenPane,
				opts: { onHandle?: (h: unknown) => void },
			) => {
				shown.pane = factory(tui, {}, {}, () => undefined);
				opts.onHandle?.({
					focus: vi.fn(),
					unfocus: vi.fn(),
					setHidden: vi.fn(),
				});
				return new Promise(() => undefined);
			},
		},
	};
	return { ctx: ctx as unknown as ExtensionContext, ui: ctx.ui, shown };
}

let shutdown: (() => Promise<unknown>) | undefined;
afterEach(async () => {
	await shutdown?.();
	shutdown = undefined;
	vi.mocked(createRoadRavenClient).mockReset();
	vi.mocked(spawn).mockClear();
	await app?.stop();
	app = undefined;
});

let app: FakeApp | undefined;

async function load(flags: Record<string, unknown>) {
	const pi = fakePi(flags);
	extension(pi as unknown as ExtensionAPI);
	const { ctx, ui, shown } = fakeCtx();
	for (const h of pi.handlers.session_start ?? []) await h({}, ctx);
	shutdown = async () => {
		for (const h of pi.handlers.session_shutdown ?? []) await h({}, ctx);
	};
	return { pi, ui, shown };
}

describe("RoadRaven MCP server", () => {
	test("is registered once, pinned, with its tools exposed directly", () => {
		const pi = fakePi();
		extension(pi as unknown as ExtensionAPI);
		expect(pi.registerMcpServer).toHaveBeenCalledTimes(1);
		expect(pi.registerMcpServer).toHaveBeenCalledWith("roadraven", MCP_SERVER);
		expect(MCP_SERVER).toEqual({
			command: "npx",
			args: ["-y", MCP_PIN],
			env: { ROADRAVEN_MCP_INSTALL: "npm" },
			exposure: "direct",
		});
	});

	test("a Pi without registerMcpServer still loads the extension", () => {
		const { registerMcpServer: _, ...pi } = fakePi();
		expect(() => extension(pi as unknown as ExtensionAPI)).not.toThrow();
		expect(pi.registerCommand).toHaveBeenCalledWith(
			"roadraven",
			expect.anything(),
		);
	});

	test("a refused registration still loads the extension", () => {
		const pi = fakePi();
		pi.registerMcpServer.mockImplementation(() => {
			throw new Error(
				'MCP server "roadraven" is registered by another extension',
			);
		});
		expect(() => extension(pi as unknown as ExtensionAPI)).not.toThrow();
		expect(pi.registerMcpServer).toHaveBeenCalledTimes(1);
		expect(pi.registerCommand).toHaveBeenCalledWith(
			"roadraven",
			expect.anything(),
		);
	});
});

describe("demo roadmap", () => {
	test("Send, Next and Show in app write nothing and tell the agent nothing", async () => {
		const { pi, ui, shown } = await load({ "rr-demo": true });
		const pane = shown.pane;
		if (!pane) throw new Error("no pane");
		const { actions } = pane as unknown as { actions: PaneActions };
		pane.data.decided = { "pi-uat-1": "pass" };
		actions.send();
		actions.next?.("pi-docs");
		actions.goTo("pi-docs");
		actions.start("pi-docs");
		expect(spawn).not.toHaveBeenCalled();
		expect(createRoadRavenClient).not.toHaveBeenCalled();
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
		expect(pi.sendMessage).not.toHaveBeenCalled();
		const said = ui.notify.mock.calls.map(([text]) => String(text));
		expect(said).toHaveLength(3);
		expect(said.every((t) => t.startsWith("RoadRaven stub · "))).toBe(true);
		expect(pane.data.snap.nodes.find((n) => n.id === "pi-docs")?.priority).toBe(
			"next",
		);
	});
});

describe("live roadmap", () => {
	const TREE = [
		{
			id: "root",
			title: "Pi plan",
			status: "in-progress",
			children: [{ id: "b", title: "Later", status: "not-started" }],
		},
	];

	test("Start agent spawns one pi on the node and the pane owns it", async () => {
		const real =
			await vi.importActual<typeof import("../src/client")>("../src/client");
		const fake = await startFakeApp();
		app = fake;
		answer(fake, (method) =>
			method === "getRoadmap"
				? {
						result: {
							schema: { title: "Doc", nodes: TREE },
							filePath: "/r.json",
							revision: 1,
						},
					}
				: { result: { nodes: [] } },
		);
		vi.mocked(createRoadRavenClient).mockImplementation((o) =>
			real.createRoadRavenClient({ ...o, sentinelPath: fake.sentinelPath }),
		);
		const { pi, shown } = await load({});
		await vi.waitFor(() => expect(shown.pane?.data.snap.nodes).toHaveLength(2));
		const pane = shown.pane;
		if (!pane) throw new Error("no pane");
		const { actions } = pane as unknown as { actions: PaneActions };
		actions.start("b");
		actions.start("b");
		await vi.waitFor(() => expect(pane.data.owner.b).toBeTruthy());
		expect(spawn).toHaveBeenCalledTimes(1);
		const args = vi.mocked(spawn).mock.calls[0]?.[1] as string[];
		expect(args.slice(-5)).toEqual([
			"--mode",
			"json",
			"-p",
			"--no-session",
			brief(flatten(TREE).find((n) => n.id === "b") ?? ({} as never)),
		]);
		expect(pi.sendMessage).toHaveBeenCalledTimes(1);
		const agentId = pane.data.owner.b ?? "";
		expect(pane.data.who[agentId]?.isDone).toBe(false);
	});
});

describe("main session", () => {
	const mainPane = (act: Record<string, string>) => {
		const data = { ...demoData("normal"), act };
		const pane = new RoadRavenPane(
			tui,
			data,
			loadPalette("amber"),
			{
				editItemNote: vi.fn(),
				editNote: vi.fn(),
				send: vi.fn(),
				start: vi.fn(),
				goTo: vi.fn(),
				retry: vi.fn(),
				unfocus: vi.fn(),
				changed: vi.fn(),
			},
			{ still: true, maxRows: () => 200 },
		);
		const text = pane.render(100).map(plain).join("\n");
		pane.dispose();
		return text;
	};

	test("a node owned by the main session shows its current action", () => {
		const doing = describeAction({ tool: "bash", command: "bun run test" });
		const text = mainPane({ [MAIN]: doing });
		expect(text).toContain("main session");
		expect(text).toContain(`↳ ${doing}`);
		expect(mainPane({})).not.toContain("↳ bash");
	});

	test("the action goes when the agent's run ends", () => {
		const data = demoData("normal");
		const live = createLive({
			client: {} as never,
			host: { apply: (fn) => fn(data), notify: vi.fn(), open: vi.fn() },
		});
		live.toolStart("bash", { command: "bun run test" });
		expect(data.act[MAIN]).toBe(
			describeAction({ tool: "bash", command: "bun run test" }),
		);
		live.agentEnd();
		expect(data.act[MAIN]).toBeUndefined();
	});
});
