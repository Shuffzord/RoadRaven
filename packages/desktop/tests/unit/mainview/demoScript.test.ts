// @vitest-environment jsdom
// The demo page replays DEMO_STEPS through the real agent dispatcher. These
// tests keep the script valid as the tools change, and pin the player's timing.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import { isDone } from "../../../../../packages/core/src/statusCategory";
import { frame, unzoom, WIDE } from "../../../src/mainview/demo/camera";
import { openCheckDesk } from "../../../src/mainview/demo/checkDesk";
import { DEMO_LINK } from "../../../src/mainview/demo/demoLink";
import { playDemo } from "../../../src/mainview/demo/player";
import {
	DEMO_STEPS,
	type DemoStep,
	demoRoadmap,
} from "../../../src/mainview/demo/script";
import { refreshProof, runChecks } from "../../../src/mainview/lib/checks";
import { handleAgentRequest } from "../../../src/mainview/rpc/agentRpcHandler";
import { readFragment } from "../../../src/mainview/share/openLink";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { makeLink } from "../../helpers/shareLink";

// A browser has no Electrobun RPC, and neither does the demo page.
vi.mock("../../../src/mainview/rpc", () => ({ electroview: null }));

afterEach(() => {
	vi.useRealTimers();
	useRoadmapStore.setState({
		schema: null,
		filePath: null,
		nodeIndex: new Map(),
		agentRevision: 0,
	});
	useEventLogStore.setState({ rows: [] });
});

describe("demo script", () => {
	it("starts from a roadmap the app would open", () => {
		expect(RoadmapSchemaSchema.safeParse(demoRoadmap()).success).toBe(true);
	});

	it("has one call refused, the done without proof, shows blocked and review, finishes the first plan and grows it", async () => {
		openCheckDesk();
		useRoadmapStore.getState().loadSchema(demoRoadmap(), null);
		const refused: unknown[] = [];
		const offStage: unknown[] = [];
		const shown = new Set<string>();
		for (const [index, step] of DEMO_STEPS.entries()) {
			// The camera can only frame, and the viewer only fold, a card that
			// exists by then.
			const named = [step.shot, step.fold].flatMap((ids) =>
				Array.isArray(ids) ? ids : [],
			);
			for (const id of named) {
				if (!useRoadmapStore.getState().nodeIndex.has(id)) {
					offStage.push({ index, id });
				}
			}
			if (!step.call) continue;
			const result = await handleAgentRequest(step.call.tool, step.call.args);
			if (!result.ok) refused.push(result);
			for (const node of useRoadmapStore.getState().nodeIndex.values()) {
				shown.add(node.status);
			}
		}
		expect(refused).toHaveLength(1);
		expect(JSON.stringify(refused[0])).toMatch(
			/proof_required.*Get Clippy past clippy/,
		);
		expect(offStage).toEqual([]);
		expect([...shown]).toEqual(expect.arrayContaining(["blocked", "review"]));

		const { nodeIndex, schema } = useRoadmapStore.getState();
		const done = (id: string) =>
			isDone(schema ?? {}, nodeIndex.get(id)?.status ?? "");
		expect(["kernel", "shell", "legacy"].filter(done)).toHaveLength(3);
		// 10 in the first plan, 90 in the encore.
		expect(nodeIndex.size).toBe(100);
	});
});

describe("demo share link", () => {
	it("holds the roadmap and the results at the end of the run", async () => {
		openCheckDesk();
		useRoadmapStore.getState().loadSchema(demoRoadmap(), null);
		for (const { call } of DEMO_STEPS)
			if (call) await handleAgentRequest(call.tool, call.args);
		await refreshProof();
		const { link, problem } = await makeLink(
			useRoadmapStore.getState().schema as RoadmapSchema,
			useProofStore.getState().states,
			{ notes: true, checks: true, links: true, data: false },
		);
		expect(problem).toBeUndefined();
		const now = new URL(link as string).hash;
		expect(
			await readFragment(DEMO_LINK).catch(String),
			`The demo ends differently now. Set DEMO_LINK to ${now}`,
		).toEqual(await readFragment(now));
	});
});

describe("demo proof", () => {
	it("fails the check once, passes it after the fix, and starts over on a replay", async () => {
		const clippy = async () => {
			await refreshProof();
			const { nodeIndex } = useRoadmapStore.getState();
			const { state, commit } =
				useProofStore.getState().states["shell-clippy"] ?? {};
			return [
				nodeIndex.get("shell-clippy")?.status,
				state,
				commit?.slice(0, 7),
			];
		};
		const play = async () => {
			openCheckDesk();
			useRoadmapStore.getState().loadSchema(demoRoadmap(), null);
			const seen: unknown[] = [];
			for (const { call } of DEMO_STEPS) {
				if (!call) continue;
				await handleAgentRequest(call.tool, call.args);
				// A viewer who presses "Run check" in the side panel changes nothing.
				await runChecks(["shell-clippy"], 0, true);
				const now = await clippy();
				if (now[0] && JSON.stringify(now) !== JSON.stringify(seen.at(-1)))
					seen.push(now);
			}
			return seen;
		};
		const acts = [
			["not-started", "not-run", undefined],
			["building", "not-run", undefined],
			["building", "failed", "4be1c0d"],
			["building", "passed", "9f3a2c1"],
			["completed", "passed", "9f3a2c1"],
		];
		expect(await play()).toEqual(acts);
		expect(await play()).toEqual(acts);
	});
});

describe("demo encore", () => {
	const created = DEMO_STEPS.flatMap(({ call }) =>
		call?.tool === "createNode" ? [call.args] : [],
	);
	const parentOf = new Map(
		created.map((args) => [String(args.id), String(args.parentId)]),
	);
	const depth = (id: string): number =>
		1 + (parentOf.has(id) ? depth(String(parentOf.get(id))) : -1);

	// More siblings make the tree taller than the canvas, and the fit stops
	// zooming out at 20%; more depth keeps all of it in the frame.
	it("grows the plan in depth, not in siblings", () => {
		const children = [...parentOf.values()];
		const widest = Math.max(
			...children.map((id) => children.filter((other) => other === id).length),
		);
		expect(widest).toBeLessThanOrEqual(4);
		expect(Math.max(...[...parentOf.keys()].map(depth))).toBe(9);
	});
});

describe("demo direction", () => {
	// The demo camera moves for 700 ms; the app's fit pans for up to 900 ms.
	const CAMERA_MS = 800;
	const FIT_PAN_MS = 950;

	/** Every step with the script time it runs at. */
	const timeline = () => {
		let at = 0;
		return DEMO_STEPS.map((step) => {
			at += step.wait;
			return { step, at };
		});
	};
	// Both make the app measure the canvas and pan.
	const APP_PANS = ["cameraFitView", "revealNode"];
	const fits = () =>
		timeline().filter(({ step }) => APP_PANS.includes(step.call?.tool ?? ""));
	const closeUps = () =>
		timeline().filter(({ step }) => Array.isArray(step.shot));

	it("fits the canvas only in a wide shot that has settled", () => {
		const pullBacks = timeline().filter(({ step }) => step.shot === "wide");
		const unsettled = fits().filter(({ at }) => {
			const zoomedIn = closeUps()
				.filter((shot) => shot.at <= at)
				.pop();
			// The run starts wide.
			if (!zoomedIn) return false;
			const pulledBack = pullBacks.find((shot) => shot.at >= zoomedIn.at);
			return !pulledBack || at - pulledBack.at < CAMERA_MS;
		});
		expect(unsettled).toEqual([]);
	});

	it("zooms in only after a fit's pan has landed", () => {
		const early = closeUps().filter((shot) =>
			fits().some((fit) => fit.at <= shot.at && shot.at - fit.at < FIT_PAN_MS),
		);
		expect(early).toEqual([]);
	});
});

describe("demo player", () => {
	const steps: DemoStep[] = [
		{
			wait: 100,
			say: { tag: "Act", text: "one" },
			fx: "glitch",
			shot: ["a"],
			fold: "all",
			call: { tool: "a", args: {} },
		},
		{ wait: 200, call: { tool: "b", args: {} } },
	];
	const quiet = {
		onSay: () => undefined,
		onFx: () => undefined,
		onShot: () => undefined,
		onFold: () => undefined,
		rate: () => 1,
	};

	it("waits before each step and reports the end", async () => {
		vi.useFakeTimers();
		const apply = vi.fn(async () => undefined);
		const onSay = vi.fn();
		const onFx = vi.fn();
		const onShot = vi.fn();
		const onFold = vi.fn();
		const run = playDemo(steps, {
			...quiet,
			apply,
			onSay,
			onFx,
			onShot,
			onFold,
		});

		await vi.advanceTimersByTimeAsync(99);
		expect(apply).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(onSay).toHaveBeenCalledWith({ tag: "Act", text: "one" });
		expect(onFx).toHaveBeenCalledWith("glitch");
		expect(onShot).toHaveBeenCalledWith(["a"]);
		expect(onFold).toHaveBeenCalledWith("all");
		expect(apply).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(200);
		expect(apply).toHaveBeenCalledTimes(2);
		await expect(run.finished).resolves.toBe(true);
	});

	it("applies nothing after stop", async () => {
		vi.useFakeTimers();
		const apply = vi.fn(async () => undefined);
		const run = playDemo(steps, { ...quiet, apply });

		await vi.advanceTimersByTimeAsync(100);
		run.stop();
		await vi.advanceTimersByTimeAsync(1000);
		expect(apply).toHaveBeenCalledTimes(1);
		await expect(run.finished).resolves.toBe(false);
	});

	it("performs nothing when stopped in the same task, even for a wait of 0", async () => {
		vi.useFakeTimers();
		const apply = vi.fn(async () => undefined);
		const onSay = vi.fn();
		const run = playDemo(
			[
				{
					wait: 0,
					say: { tag: "Act", text: "first" },
					call: { tool: "a", args: {} },
				},
			],
			{ ...quiet, apply, onSay },
		);
		run.stop();

		await vi.advanceTimersByTimeAsync(1000);
		expect(onSay).not.toHaveBeenCalled();
		expect(apply).not.toHaveBeenCalled();
		await expect(run.finished).resolves.toBe(false);
	});

	it("holds while the rate is 0 and follows a new rate", async () => {
		vi.useFakeTimers();
		let rate = 0;
		const apply = vi.fn(async () => undefined);
		const run = playDemo(steps, { ...quiet, apply, rate: () => rate });

		await vi.advanceTimersByTimeAsync(1000);
		expect(apply).not.toHaveBeenCalled();
		// Double speed: the 100 ms wait takes one 50 ms tick.
		rate = 2;
		await vi.advanceTimersByTimeAsync(50);
		expect(apply).toHaveBeenCalledTimes(1);
		// Half speed: the 200 ms wait takes 400 ms.
		rate = 0.5;
		await vi.advanceTimersByTimeAsync(350);
		expect(apply).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(50);
		expect(apply).toHaveBeenCalledTimes(2);
		await expect(run.finished).resolves.toBe(true);
	});
});

describe("demo camera", () => {
	it("puts a framed card in the middle of the stage, at the closest zoom", () => {
		const cam = frame(
			[{ left: 500, top: 200, right: 700, bottom: 300 }],
			1200,
			600,
		);
		expect(cam.k).toBe(2.2);
		expect(cam.x + cam.k * 600).toBeCloseTo(600);
		expect(cam.y + cam.k * 250).toBeCloseTo(300);
	});

	it("never shows what lies past the edge of the stage", () => {
		const cam = frame(
			[{ left: 1100, top: 540, right: 1200, bottom: 600 }],
			1200,
			600,
		);
		expect(cam.x).toBeCloseTo(1200 * (1 - cam.k));
		expect(cam.y).toBeCloseTo(600 * (1 - cam.k));
	});

	it("stays wide for cards that span the stage, and for none", () => {
		const corners = [
			{ left: 0, top: 0, right: 100, bottom: 100 },
			{ left: 1100, top: 500, right: 1200, bottom: 600 },
		];
		expect(frame(corners, 1200, 600)).toEqual(WIDE);
		expect(frame([], 1200, 600)).toEqual(WIDE);
	});

	it("reads a card measured under a zoom back as it was laid out", () => {
		const stage = { left: 0, top: 50, right: 1200, bottom: 650 };
		const onScreen = { left: 380, top: 240, right: 820, bottom: 460 };
		const card = unzoom(onScreen, stage, { x: -720, y: -250, k: 2.2 });
		expect(card.left).toBeCloseTo(500);
		expect(card.top).toBeCloseTo(200);
		expect(card.right).toBeCloseTo(700);
		expect(card.bottom).toBeCloseTo(300);
	});
});
