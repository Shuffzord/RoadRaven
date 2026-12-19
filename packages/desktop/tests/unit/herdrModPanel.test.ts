import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildView } from "../../../../herdr/roadraven-mod/mods/roadraven/model.js";

// main.js imports Herdr's own modules, which do not exist here.
const h = vi.hoisted(() => {
	class FakeInput {
		v: string;
		handlers: Record<string, () => void> = {};
		constructor(v: string) {
			this.v = v;
		}
		static new(o: { value?: string }) {
			return new FakeInput(o.value ?? "");
		}
		value() {
			return this.v;
		}
		set_value(v: string) {
			this.v = v;
		}
		on(event: string, fn: () => void) {
			this.handlers[event] = fn;
		}
		// What a person typing does: the text changes, then "change" fires.
		type(v: string) {
			this.v = v;
			this.handlers.change?.();
		}
	}
	return {
		FakeInput,
		hc: vi.fn(),
		notify: vi.fn(),
		run: vi.fn(),
		terminals: vi.fn(),
		panes: vi.fn(),
		spaces: vi.fn(),
		props: vi.fn(() => ({})),
	};
});

// Herdr's modules are not packages: each name gets a stand-in before main.js is imported.
const standIns: Record<string, Record<string, unknown>> = {
	herdr: {
		agents: vi.fn(() => []),
		terminals: h.terminals,
		panes: h.panes,
		spaces: h.spaces,
		run: h.run,
		props: h.props,
		hc: h.hc,
		notify: h.notify,
		home: vi.fn(),
		appHome: vi.fn(),
		exec: vi.fn(),
		readTextFile: vi.fn(),
		checking: vi.fn(),
		window: vi.fn(),
		settings: vi.fn(),
		nextCommand: vi.fn(),
		fonts: vi.fn(),
		knownAgents: vi.fn(),
		layout: vi.fn(),
		theme: vi.fn(),
	},
	"gpui-kit": { View: class {}, div: vi.fn(), svg: vi.fn(), image: vi.fn() },
	"gpui-base": {
		InputState: h.FakeInput,
		v_flex: vi.fn(),
		h_flex: vi.fn(),
		Scrollbar: {},
		ScrollHandle: {},
		Button: {},
		Input: {},
		TextView: {},
	},
	websocket: { WebSocket: {} },
};
for (const [name, exports] of Object.entries(standIns)) {
	vi.doMock(name, () => exports);
}

const ROOT = join(__dirname, "../../../..");
const { default: Panel } = await import(
	pathToFileURL(join(ROOT, "herdr/roadraven-mod/mods/roadraven/main.js")).href
);

type Field = { value(): string; type(v: string): void };
type Cx = {
	notify(): void;
	timer: { after(ms: number, fn: () => void): void };
};
type PanelLike = {
	ui: Record<string, unknown> & { decided: Record<string, string> };
	itemText: Record<string, string>;
	inputs: Map<string, Field>;
	batchInput: Field;
	view: unknown;
	filePath?: string;
	known?: unknown;
	ask: unknown;
	fresh: unknown;
	toggleDecision(id: string, d: string, cx: Cx): void;
	itemInput(id: string, d: string | undefined): Field | null;
	noteOf(id: string): string;
	sendDecisions(cx: Cx): Promise<unknown>;
	startIfStillOpen(n: unknown, cx: Cx): Promise<unknown>;
};

const cx: Cx = {
	notify: () => {
		// nothing is drawn here
	},
	timer: { after: (_ms, fn) => fn() },
};

const newPanel = (): PanelLike => {
	const p = Object.create(Panel.prototype) as PanelLike;
	p.ui = { decided: {}, sending: false, lastSent: null, chosen: null };
	p.itemText = {};
	p.inputs = new Map();
	p.batchInput = h.FakeInput.new({ value: "" });
	return p;
};

const ITEM = {
	id: "u",
	title: "u",
	status: "in-progress",
	type: "uat",
};
const NODES = [
	{
		id: "r",
		title: "r",
		status: "in-progress",
		children: [ITEM, { id: "n1", title: "Build it", status: "not-started" }],
	},
];

beforeEach(() => {
	h.hc.mockReset();
	h.notify.mockReset();
	h.run.mockReset();
	h.terminals.mockReset();
	h.panes.mockReset();
	h.spaces.mockReset();
});

describe("herdr roadraven panel: one note per item", () => {
	it("shows in the field the text Send writes, after Pass, Fail, Pass", () => {
		const p = newPanel();
		p.toggleDecision("u", "pass", cx);
		p.itemInput("u", "pass")?.type("A");
		p.toggleDecision("u", "fail", cx);
		p.itemInput("u", "fail")?.type("B");
		p.toggleDecision("u", "pass", cx);
		const field = p.itemInput("u", p.ui.decided.u);
		expect(field?.value()).toBe("B");
		expect(p.noteOf("u")).toBe(field?.value());
	});

	it("carries a note typed under one decision over to the other", () => {
		const p = newPanel();
		p.toggleDecision("u", "pass", cx);
		p.itemInput("u", "pass")?.type("A");
		p.toggleDecision("u", "fail", cx);
		expect(p.itemInput("u", "fail")?.value()).toBe("A");
		expect(p.noteOf("u")).toBe("A");
	});
});

describe("herdr roadraven panel: Send and the agent it tells", () => {
	const setup = (status: string) => {
		const p = newPanel();
		p.view = buildView({
			roadmap: { title: "Doc", nodes: NODES },
			statusConfig: [],
			agents: [
				{
					address: "t1",
					pane: "p1",
					status,
					program: { name: "Claude Code" },
				},
			],
			terminals: [],
			panes: [],
		});
		p.ui.decided = { u: "pass" };
		p.itemText = { u: "fine" };
		p.batchInput = h.FakeInput.new({ value: "for the orchestrator" });
		const asked: string[] = [];
		p.ask = async (_cx: Cx, method: string) => {
			asked.push(method);
			if (method === "getRoadmap") {
				return { revision: 1, schema: { nodes: NODES } };
			}
			if (method === "getStatusConfig") return { statusConfig: [] };
			return {};
		};
		return { p, asked };
	};

	it("writes nothing and keeps everything when the agent is asking something", async () => {
		const { p, asked } = setup("blocked");
		await p.sendDecisions(cx);
		expect(asked).not.toContain("updateNodes");
		expect(asked).not.toContain("updateNodeNotes");
		expect(h.hc).not.toHaveBeenCalled();
		expect(p.ui.decided).toEqual({ u: "pass" });
		expect(p.itemText).toEqual({ u: "fine" });
		expect(p.batchInput.value()).toBe("for the orchestrator");
		expect(h.notify).toHaveBeenCalledWith({
			title:
				"RoadRaven · Claude Code is asking something in its terminal. Answer it there first, then Send again.",
			level: "warning",
		});
	});

	it("keeps the orchestrator note in its field when the agent could not be told", async () => {
		h.hc.mockResolvedValue({ code: 9, stderr: "is blocked (waiting)" });
		const { p, asked } = setup("idle");
		await p.sendDecisions(cx);
		expect(asked).toContain("updateNodes");
		expect(p.ui.decided).toEqual({});
		expect(p.batchInput.value()).toBe("for the orchestrator");
		expect(h.notify).toHaveBeenCalledWith({
			title:
				"RoadRaven · statuses written, but Claude Code could not be told; your note is still in the field",
			level: "warning",
		});
	});

	it("keeps the orchestrator note when hc rejects", async () => {
		h.hc.mockRejectedValue(new Error("no hc"));
		const { p } = setup("idle");
		await p.sendDecisions(cx);
		expect(p.batchInput.value()).toBe("for the orchestrator");
	});

	it("clears the orchestrator note once the agent was told", async () => {
		h.hc.mockResolvedValue({ code: 0, stderr: "" });
		const { p } = setup("idle");
		await p.sendDecisions(cx);
		expect(p.batchInput.value()).toBe("");
	});
});

describe("herdr roadraven panel: Run labels its own terminal", () => {
	const start = async (filePath: string | undefined) => {
		const p = newPanel();
		p.filePath = filePath;
		p.known = [{ installed: true, run: ["claude"], name: "Claude Code" }];
		p.fresh = async () => ({
			items: [{ id: "n1", title: "Build it", category: "open" }],
		});
		h.hc.mockResolvedValue({ code: 0, stderr: "" });
		const first = [{ address: "t1" }];
		const later = [{ address: "t1" }, { address: "t3" }, { address: "t2" }];
		h.terminals.mockReturnValueOnce(first).mockReturnValue(later);
		h.panes.mockReturnValue([
			{ pane: "p1", terminal: "t1", tab: "s-1", cwd: null },
			{ pane: "p3", terminal: "t3", tab: "s-1", cwd: null },
			{ pane: "p2", terminal: "t2", tab: "s-2", cwd: null },
		]);
		h.spaces.mockReturnValue([
			{
				tabs: [
					{ id: "s-1", name: "work" },
					{ id: "s-2", name: "rr-build-it" },
				],
			},
		]);
		await p.startIfStillOpen({ id: "n1", title: "Build it" }, cx);
	};

	it("labels the new terminal of the tab it asked for, not another new one, with both labels", async () => {
		await start("C:\\Work\\Road\\v.json");
		expect(h.hc).toHaveBeenCalledTimes(1);
		expect(h.hc).toHaveBeenCalledWith([
			"label",
			"t2",
			"roadraven.node=n1",
			"roadraven.file=C:/Work/Road/v.json",
		]);
	});

	it("stamps no file label for an untitled roadmap", async () => {
		await start(undefined);
		expect(h.hc).toHaveBeenCalledWith(["label", "t2", "roadraven.node=n1"]);
	});
});
