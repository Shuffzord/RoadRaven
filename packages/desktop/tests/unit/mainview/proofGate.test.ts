// Every way to a done status meets the gate for node checks
// (docs/node-proof.md, rule 8). The main process is a table of states here;
// tests/unit/bun/checks/engine.test.ts tests the real one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkOf } from "../../../../../packages/core/src/check";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type { CheckRequest, CheckState } from "../../../../../shared/checks";

const main = vi.hoisted(() => ({
	/** By node id; a check nobody set here has not run. */
	states: {} as Record<string, string>,
	/** The protected files that made a failed check fail. */
	changedFiles: undefined as string[] | undefined,
	asked: [] as unknown[],
	commit: null as string | null,
	whileAsked: () => undefined as unknown,
	answer(request: unknown) {
		main.asked.push(request);
		const states = { ...main.states };
		main.whileAsked();
		return Promise.resolve(
			(request as CheckRequest).targets.map(({ nodeId }) => ({
				nodeId,
				state: states[nodeId] ?? "not-run",
				...(states[nodeId] === "failed" &&
					main.changedFiles && {
						changedFiles: main.changedFiles,
						commit: "d".repeat(40),
					}),
			})) as CheckState[],
		);
	},
}));
vi.mock("../../../src/mainview/rpc", () => ({
	electroview: {
		rpc: {
			request: {
				getCheckStates: main.answer,
				runChecks: main.answer,
				currentCommit: () => Promise.resolve({ commit: main.commit }),
			},
		},
	},
}));

import { validateToolInput } from "../../../src/bun/agentToolSchemas";
import { refreshProof } from "../../../src/mainview/lib/checks";
import {
	applyStatusEvents,
	changeStatus,
	noteLateStarts,
} from "../../../src/mainview/lib/proofGate";
import { handleAgentRequest } from "../../../src/mainview/rpc/agentRpcHandler";
import { useEventLogStore } from "../../../src/mainview/store/eventLogStore";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { useToastStore } from "../../../src/mainview/store/toastStore";

const check = { run: ["bun", "run", "test"] };
const makeCheck = () => ({ files: { unchanged: ["tests/**"] } });
const makeSchema = (): RoadmapSchema => ({
	version: "1.0",
	title: "Plan",
	nodes: [
		{
			id: "goal",
			title: "Goal",
			status: "in-progress",
			children: [
				{
					id: "phase",
					title: "Phase",
					status: "in-progress",
					check,
					children: [
						{ id: "task", title: "Task", status: "in-progress" },
						{ id: "look", title: "Look", status: "not-started", type: "uat" },
					],
				},
				{ id: "free", title: "Free", status: "in-progress" },
				{
					id: "files",
					title: "Files",
					status: "not-started",
					check: makeCheck(),
				},
			],
		},
	],
});

const store = () => useRoadmapStore.getState();
const node = (id: string) => store().nodeIndex.get(id);
const statusOf = (id: string) => node(id)?.status;
const call = (tool: string, args: Record<string, unknown>) =>
	handleAgentRequest(tool, args);
const setDone = (nodeId: string) =>
	call("updateNodeStatus", { nodeId, status: "completed" });

beforeEach(() => {
	main.states = {};
	main.changedFiles = undefined;
	main.asked = [];
	main.commit = "c".repeat(40);
	main.whileAsked = () => undefined;
	store().loadSchema(makeSchema(), "/p/plan.json");
});
afterEach(() => {
	useRoadmapStore.setState({ schema: null, nodeIndex: new Map() });
	useEventLogStore.setState({ rows: [] });
	useToastStore.setState({ toasts: [] });
	useProofStore.setState({ states: {}, pending: null });
});

describe("an agent's move to done", () => {
	it("is refused with the reason until the node's check passed", async () => {
		expect(await setDone("phase")).toMatchObject({
			ok: false,
			code: "proof_required",
			hint: expect.stringContaining("checkNode"),
			data: { checks: [{ nodeId: "phase", command: "bun run test" }] },
		});
		expect(statusOf("phase")).toBe("in-progress");
		main.states.phase = "passed";
		expect((await setDone("phase")).ok).toBe(true);
		expect(statusOf("phase")).toBe("completed");
	});

	it("is refused in every state but passed and accepted", async () => {
		for (const state of ["stale", "failed", "running", "needs-approval"]) {
			main.states.phase = state;
			expect(await setDone("phase")).toMatchObject({ code: "proof_required" });
		}
	});

	it("takes the category name for the status it stands for", async () => {
		const args = { nodeId: "phase", status: "done" };
		expect(await call("updateNodeStatus", args)).toMatchObject({
			code: "proof_required",
		});
	});

	it("needs the ancestor's check for a task and every check below for a parent", async () => {
		expect((await setDone("task")).ok).toBe(false);
		expect(await setDone("goal")).toMatchObject({
			data: { checks: [{ nodeId: "phase" }, { nodeId: "files" }] },
		});
		main.states.phase = "passed";
		expect((await setDone("task")).ok).toBe(true);
	});

	it("leaves unguarded and uat nodes as they were", async () => {
		expect((await setDone("free")).ok).toBe(true);
		expect((await setDone("look")).ok).toBe(true);
		expect(main.asked).toEqual([]);
	});

	it("refuses the whole batch, naming the item", async () => {
		const result = await call("updateNodes", {
			updates: [
				{ nodeId: "free", status: "completed" },
				{ nodeId: "phase", status: "completed" },
			],
		});
		expect(result).toMatchObject({
			ok: false,
			code: "batch_validation_failed",
			data: {
				failures: [{ index: 1, nodeId: "phase", code: "proof_required" }],
			},
		});
		expect(statusOf("free")).toBe("in-progress");
	});

	it("counts a check and a branch that come in the same batch", async () => {
		const updates = [
			{ nodeId: "free", status: "completed", check, git: { branch: "b" } },
		];
		expect((await call("updateNodes", { updates })).ok).toBe(false);
		expect(main.asked[0]).toMatchObject({
			targets: [{ nodeId: "free", check, branch: "b", done: false }],
		});
	});

	it("is refused for a new node under a check, and for one with a check", async () => {
		const create = (args: Record<string, unknown>) =>
			call("createNode", { title: "New", status: "completed", ...args });
		expect(await create({ parentId: "phase" })).toMatchObject({
			code: "proof_required",
		});
		expect(await create({ parentId: "free", check })).toMatchObject({
			code: "proof_required",
		});
		expect((await create({ parentId: "free" })).ok).toBe(true);
	});

	it("leaves a stale revision to the revision check", async () => {
		const args = {
			nodeId: "phase",
			status: "completed",
			expectedRevision: 999,
		};
		expect(await call("updateNodeStatus", args)).toMatchObject({
			code: "stale_write",
		});
	});

	it("is kept in the event log when refused", async () => {
		await setDone("phase");
		expect(useEventLogStore.getState().rows).toMatchObject([
			{ nodeId: "phase", meta: { code: "proof_required" } },
		]);
	});
});

describe("an agent that goes around the check", () => {
	const refused = { ok: false, code: "proof_required" };
	const move = (nodeId: string, newParentId: string) =>
		call("moveNode", { nodeId, newParentId });

	it("cannot turn a guarded node into one that a person judges", async () => {
		expect(
			await call("updateNodeType", { nodeId: "task", type: "uat" }),
		).toMatchObject({ code: "check_locked" });
		expect(
			(await call("updateNodeType", { nodeId: "free", type: "uat" })).ok,
		).toBe(true);
		expect(
			await call("createNode", {
				parentId: "phase",
				title: "Seen",
				type: "uat",
				status: "done",
			}),
		).toMatchObject(refused);
	});

	it("cannot take started work out from under its check", async () => {
		const locked = { ok: false, code: "check_locked" };
		expect(await move("task", "free")).toMatchObject(locked);
		const weak = { updates: [{ nodeId: "task", check: { landedOn: "main" } }] };
		expect(await call("updateNodes", weak)).toMatchObject(locked);
		expect(node("task")?.check).toBeUndefined();
	});

	it("cannot move a finished node under an unproven check", async () => {
		await setDone("free");
		expect(await move("free", "phase")).toMatchObject({
			...refused,
			hint: expect.stringContaining('Set "Free" back'),
		});
		main.states.phase = "passed";
		expect((await move("free", "phase")).ok).toBe(true);
	});

	it("cannot rewrite a phase's check once a task under it has started", async () => {
		await call("createNode", {
			parentId: "files",
			title: "First",
			status: "in-progress",
		});
		expect(node("files")).toMatchObject({
			status: "not-started",
			check: { locked: true, base: "c".repeat(40) },
		});
		const updates = [{ nodeId: "files", check }];
		expect((await call("updateNodes", { updates })).ok).toBe(false);
		expect((await call("deleteNode", { nodeId: "files" })).ok).toBe(false);
	});

	it("cannot finish new work on the word for a phase that is done", async () => {
		main.states.phase = "passed";
		await setDone("phase");
		main.asked = [];
		main.states.phase = "stale";
		expect(await setDone("task")).toMatchObject({
			...refused,
			hint: expect.stringContaining('"Phase" is done already'),
		});
		// Asked as if the phase were open: its result for finished work, or the
		// user's word, is no answer.
		expect(main.asked[0]).toMatchObject({
			targets: [{ nodeId: "phase", done: false }],
		});
		main.asked = [];
		await setDone("goal");
		expect(main.asked[0]).toMatchObject({
			targets: [
				{ nodeId: "phase", done: true },
				{ nodeId: "files", done: false },
			],
		});
	});

	it("cannot win with two writes at once", async () => {
		const both = await Promise.all([setDone("free"), move("files", "free")]);
		expect(both.map((r) => r.ok)).toEqual([true, false]);
		store().loadSchema(makeSchema(), "/p/plan.json");
		const other = await Promise.all([move("free", "phase"), setDone("free")]);
		expect(other.map((r) => r.ok)).toEqual([true, false]);
	});

	it("cannot name a revision that another write is about to make", async () => {
		const expectedRevision = store().agentRevision + 1;
		const args = { nodeId: "phase", status: "completed", expectedRevision };
		const [, result] = await Promise.all([
			call("renameNode", { nodeId: "free", title: "New" }),
			call("updateNodeStatus", args),
		]);
		expect(result.ok).toBe(false);
		expect(statusOf("phase")).toBe("in-progress");
	});

	it("cannot hide the phase's check behind a second node with its id", async () => {
		const schema = makeSchema();
		schema.nodes.push({ id: "phase", title: "Decoy", status: "not-started" });
		store().loadSchema(schema, "/p/plan.json");
		expect(await setDone("task")).toMatchObject(refused);
		expect(await call("checkNode", { nodeId: "task" })).toMatchObject({
			data: { mayBeDone: false, checks: [{ state: "unavailable" }] },
		});
	});

	it("cannot put an unproven check under a done node", async () => {
		await setDone("free");
		expect(await move("files", "free")).toMatchObject(refused);
		const created = { parentId: "free", title: "New", check };
		expect(await call("createNode", created)).toMatchObject(refused);
		expect(node("free")?.children).toBeUndefined();
	});

	it("cannot use a second node with the same id", async () => {
		const schema = makeSchema();
		schema.nodes[0].children?.unshift({
			id: "task",
			title: "Decoy",
			status: "in-progress",
		});
		store().loadSchema(schema, "/p/plan.json");
		expect(await setDone("task")).toMatchObject(refused);
	});

	it("cannot win a race with another write or another file", async () => {
		main.states.phase = "passed";
		main.whileAsked = () => {
			main.whileAsked = () => undefined;
			main.states.phase = "failed";
			store().renameNode("free", "Renamed meanwhile");
		};
		expect(await setDone("task")).toMatchObject(refused);
		main.states.phase = "passed";
		main.whileAsked = () => {
			main.whileAsked = () => undefined;
			store().loadSchema(makeSchema(), "/p/other.json");
		};
		await applyStatusEvents([
			{ nodeId: "task", status: "completed", lastEventAt: 1 },
		]);
		expect(statusOf("task")).toBe("in-progress");
	});

	it("keeps an expectedRevision good when the write starts the work", async () => {
		const { agentRevision } = store();
		const args = { nodeId: "files", status: "in-progress" };
		expect(
			(
				await call("updateNodeStatus", {
					...args,
					expectedRevision: agentRevision,
				})
			).ok,
		).toBe(true);
		expect(node("files")?.check).toMatchObject({ locked: true });
	});
});

describe("an agent and the check itself", () => {
	const update = (item: Record<string, unknown>) =>
		call("updateNodes", { updates: [item] });

	it("can add one, not change it; the same one again is no change", async () => {
		expect((await update({ nodeId: "free", check })).ok).toBe(true);
		expect(node("free")?.check).toMatchObject({ ...check, locked: true });
		expect((await update({ nodeId: "free", check })).ok).toBe(true);
		expect(
			await update({ nodeId: "free", check: { run: ["true"] } }),
		).toMatchObject({ data: { failures: [{ code: "check_locked" }] } });
	});

	it("can still correct one, or delete the node, before work starts", async () => {
		const better = { run: ["bun", "run", "test:unit"] };
		expect((await update({ nodeId: "files", check: better })).ok).toBe(true);
		expect(node("files")?.check).toEqual(better);
		await update({ nodeId: "files", status: "in-progress" });
		await update({ nodeId: "files", status: "not-started" });
		expect((await update({ nodeId: "files", check })).ok).toBe(false);
		expect((await call("deleteNode", { nodeId: "files" })).ok).toBe(false);
		store().loadSchema(makeSchema(), "/p/plan.json");
		expect((await call("deleteNode", { nodeId: "files" })).ok).toBe(true);
	});

	it("cannot slip a second check in with the first", async () => {
		const updates = [
			{ nodeId: "free", check },
			{ nodeId: "free", check: { run: ["true"] } },
		];
		expect((await call("updateNodes", { updates })).ok).toBe(false);
		expect(node("free")?.check).toBeUndefined();
	});

	it("cannot delete a node that has one, or a parent of one", async () => {
		for (const nodeId of ["phase", "goal"])
			expect(await call("deleteNode", { nodeId, cascade: true })).toMatchObject(
				{ code: "check_locked" },
			);
		expect((await call("deleteNode", { nodeId: "task" })).ok).toBe(true);
	});

	it("does not lock it for a write that is refused", async () => {
		const updates = [
			{ nodeId: "files", status: "in-progress" },
			{ nodeId: "nope", status: "in-progress" },
		];
		expect((await call("updateNodes", { updates })).ok).toBe(false);
		await applyStatusEvents([
			{ nodeId: "files", status: "completed", lastEventAt: 1 },
		]);
		expect(node("files")?.check).toEqual(makeCheck());
	});

	it("notes the commit later for work that started before the first save", async () => {
		main.commit = null;
		await update({ nodeId: "files", status: "in-progress" });
		expect(node("files")?.check).toEqual({ ...makeCheck(), locked: true });
		main.commit = "d".repeat(40);
		await noteLateStarts();
		expect(checkOf(node("files"))?.base).toBe(main.commit);
		// Not for a node that is still open or done, and never twice.
		main.commit = "e".repeat(40);
		await noteLateStarts();
		expect(checkOf(node("files"))?.base).toBe("d".repeat(40));
	});

	it("notes the starting commit once, when work starts", async () => {
		const start = { nodeId: "files", status: "in-progress" };
		await call("updateNodeStatus", start);
		expect(checkOf(node("files"))?.base).toBe("c".repeat(40));
		const files = { unchanged: ["src/**"] };
		await update({ nodeId: "free", check: { files } });
		expect(checkOf(node("free"))?.base).toBe("c".repeat(40));
	});
});

describe("work that began under a check", () => {
	const reset = (nodeId: string) =>
		call("updateNodeStatus", { nodeId, status: "not-started" });
	const move = (nodeId: string, newParentId: string) =>
		call("moveNode", { nodeId, newParentId });
	const start = (nodeId: string) =>
		call("updateNodeStatus", { nodeId, status: "in-progress" });
	const giveCheck = (nodeId: string) =>
		call("updateNodes", {
			updates: [{ nodeId, check: { run: ["true"] } }],
		});
	const create = async (parentId: string, title: string) => {
		const made = await call("createNode", { parentId, title });
		return (made as { data: { nodeId: string } }).data.nodeId;
	};
	const locked = { code: "check_locked" };
	beforeEach(async () => {
		// The way it is in a running plan: the start was seen and noted.
		await reset("task");
		await start("task");
	});

	it("does not leave it by a reset to open", async () => {
		expect((await reset("task")).ok).toBe(true);
		expect(await move("task", "free")).toMatchObject(locked);
		expect(await setDone("task")).toMatchObject({ code: "proof_required" });
		expect(statusOf("task")).toBe("not-started");
	});

	it("nor by a reset sent as an event or in a batch", async () => {
		await applyStatusEvents([
			{ nodeId: "task", status: "not-started", lastEventAt: 1 },
		]);
		expect(await move("task", "free")).toMatchObject(locked);
		await start("task");
		await call("updateNodes", {
			updates: [{ nodeId: "task", status: "not-started" }],
		});
		expect(await move("task", "free")).toMatchObject(locked);
	});

	it("nor with a check of its own, or inside a node that gets one or moves", async () => {
		await reset("task");
		expect((await giveCheck("task")).ok).toBe(false);
		const group = await create("phase", "Group");
		expect((await move("task", group)).ok).toBe(true);
		expect(await move(group, "free")).toMatchObject(locked);
		expect((await giveCheck(group)).ok).toBe(false);
	});

	it("nor when it is deleted and made again elsewhere under its id", async () => {
		await reset("task");
		expect((await call("deleteNode", { nodeId: "task" })).ok).toBe(true);
		const again = { id: "task", title: "Task" };
		expect(
			await call("createNode", { ...again, parentId: "free" }),
		).toMatchObject(locked);
		expect((await call("createNode", { ...again, parentId: "phase" })).ok).toBe(
			true,
		);
	});

	it("nor once it is done", async () => {
		const stage = await create("goal", "Stage");
		expect((await move("phase", stage)).ok).toBe(true);
		main.states.phase = "passed";
		expect((await setDone("task")).ok).toBe(true);
		expect(await move("task", "free")).toMatchObject(locked);
		expect((await setDone("phase")).ok).toBe(true);
		// The stage could then be done whatever becomes of the phase.
		expect(await move("phase", "goal")).toMatchObject(locked);
	});

	it("counts when the start was never noted, as in a file written by hand", async () => {
		store().loadSchema(makeSchema(), "/p/plan.json");
		await reset("phase");
		await reset("task");
		expect((await giveCheck("phase")).ok).toBe(false);
		expect(await move("task", "free")).toMatchObject(locked);
		store().loadSchema(makeSchema(), "/p/plan.json");
		await applyStatusEvents([
			{ nodeId: "task", status: "not-started", lastEventAt: 1 },
		]);
		expect(await move("task", "free")).toMatchObject(locked);
	});

	it("counts for a task a file has as done, once it is set back", async () => {
		const finished = () => {
			const schema = makeSchema();
			const [phase] = schema.nodes[0].children ?? [];
			phase.status = "not-started";
			if (phase.children) phase.children[0].status = "completed";
			store().loadSchema(schema, "/p/plan.json");
		};
		finished();
		// Finished work alone locks nothing: its check may come later.
		expect(
			(await call("updateNodeStatus", { nodeId: "free", status: "blocked" }))
				.ok,
		).toBe(true);
		expect(checkOf(node("phase"))?.locked).toBeUndefined();
		await reset("task");
		expect(await move("task", "free")).toMatchObject(locked);
		finished();
		await applyStatusEvents([
			{ nodeId: "task", status: "not-started", lastEventAt: 1 },
		]);
		expect(await move("task", "free")).toMatchObject(locked);
	});

	it("does not make the write that notes it a stale one", async () => {
		store().loadSchema(makeSchema(), "/p/plan.json");
		const expectedRevision = store().agentRevision;
		const rename = { nodeId: "free", status: "blocked", expectedRevision };
		expect((await call("updateNodeStatus", rename)).ok).toBe(true);
		expect(await call("updateNodeStatus", rename)).toMatchObject({
			code: "stale_write",
		});
	});

	it("is yours to move, and agents can go on from there", async () => {
		store().moveNode("task", "free");
		expect((await start("free")).ok).toBe(true);
		expect((await setDone("task")).ok).toBe(true);
	});

	it("does not hold a task that never started", async () => {
		const later = await create("phase", "Later");
		expect((await move(later, "free")).ok).toBe(true);
	});
});

describe("a noted start", () => {
	it("is a write that every window gets, with the revision answered", async () => {
		const updates = [{ nodeId: "files", status: "in-progress" }];
		const seen: unknown[] = [];
		const stop = useRoadmapStore.subscribe((now, before) => {
			if (now.agentRevision !== before.agentRevision)
				seen.push(checkOf(now.nodeIndex.get("files"))?.base);
		});
		const result = await call("updateNodes", { updates });
		stop();
		expect(seen.at(-1)).toBe("c".repeat(40));
		expect(result).toMatchObject({
			data: { revision: store().agentRevision },
		});
	});
});

describe("a started phase that its stage waits for", () => {
	it("stays under it, but can move within", async () => {
		await call("updateNodeStatus", { nodeId: "files", status: "in-progress" });
		const { nodeId: other } = (
			(await call("createNode", { parentId: "goal", title: "Other" })) as {
				data: { nodeId: string };
			}
		).data;
		const move = (nodeId: string, newParentId: string) =>
			call("moveNode", { nodeId, newParentId });
		expect(await move("files", other)).toMatchObject({ ok: true });
		// Away from "Other", which could then be done without it.
		expect(await move("files", "goal")).toMatchObject({
			code: "check_locked",
			error: expect.stringContaining("Other"),
		});
		expect(await move(other, "free")).toMatchObject({ ok: true });
	});
});

describe("checkNode", () => {
	it("says whether the node may be done and what is next", async () => {
		main.states.phase = "needs-approval";
		expect(await call("checkNode", { nodeId: "task" })).toMatchObject({
			ok: true,
			data: { mayBeDone: false, next: expect.stringContaining("Allow") },
		});
		main.states.phase = "passed";
		expect(await call("checkNode", { nodeId: "phase" })).toMatchObject({
			data: { mayBeDone: true },
		});
	});

	const touched = () => {
		main.states.phase = "failed";
		main.changedFiles = ["tests/a.test.ts"];
	};
	const question = expect.stringContaining("the orchestrator of this plan");

	it("returns a changed protected test to the orchestrator", async () => {
		touched();
		expect(await call("checkNode", { nodeId: "task" })).toMatchObject({
			data: { mayBeDone: false, next: question },
		});
	});

	it("so does a refused done", async () => {
		touched();
		expect(await setDone("phase")).toMatchObject({
			code: "proof_required",
			hint: question,
		});
	});

	it("notes the answer, which alone makes nothing done", async () => {
		touched();
		const revision = store().agentRevision;
		const correction = "It read 5 as 6.";
		expect(
			await call("checkNode", { nodeId: "phase", correction }),
		).toMatchObject({ ok: true, data: { mayBeDone: false } });
		expect(node("phase")?.check).toEqual({
			...check,
			corrections: [
				{
					commit: "d".repeat(40),
					files: ["tests/a.test.ts"],
					reason: correction,
				},
			],
		});
		expect(store().agentRevision).toBeGreaterThan(revision);
		expect(statusOf("phase")).toBe("in-progress");
	});

	it("takes no reason that says nothing", () => {
		const input = { nodeId: "phase", correction: "  " };
		expect(validateToolInput("checkNode", input).ok).toBe(false);
	});

	it("notes no correction for a check that failed for another reason", async () => {
		for (const [nodeId, state] of [
			["phase", "failed"],
			["phase", "passed"],
			["phase", "needs-approval"],
			["task", "failed"],
		]) {
			main.states.phase = state;
			expect(
				await call("checkNode", { nodeId, correction: "Trust me." }),
			).toMatchObject({ code: "invalid_input" });
		}
		expect(node("phase")?.check).toEqual(check);
	});

	it("says so when nothing guards the node, or there is no node", async () => {
		expect(await call("checkNode", { nodeId: "free" })).toMatchObject({
			data: {
				mayBeDone: true,
				checks: [],
				next: "No check guards this node, so done is accepted on your word. If the work should be proven, add one with updateNodes({ updates: [{ nodeId, check }] }).",
			},
		});
		expect(await call("checkNode", { nodeId: "nope" })).toMatchObject({
			code: "node_not_found",
		});
	});
});

describe("the event path", () => {
	const event = (nodeId: string, status = "completed") => ({
		nodeId,
		status,
		source: "ci",
		lastEventAt: 1,
	});

	it("drops an unproven done with a toast and applies the rest", async () => {
		await applyStatusEvents([event("phase"), event("free")]);
		expect(statusOf("phase")).toBe("in-progress");
		expect(statusOf("free")).toBe("completed");
		expect(useToastStore.getState().toasts[0].detail).toContain("Phase");
		main.states.phase = "passed";
		await applyStatusEvents([event("phase")]);
		expect(statusOf("phase")).toBe("completed");
	});

	it("drops one replayed from the log on load, quietly", async () => {
		await applyStatusEvents([event("phase")], true);
		expect(statusOf("phase")).toBe("in-progress");
		expect(useToastStore.getState().toasts).toEqual([]);
	});
});

describe("a view of another tool's plan files", () => {
	const marked = () => {
		const schema = makeSchema();
		schema.nodes[0].metadata = { planView: true };
		return schema;
	};

	it("takes no write, wherever the marked file lies", async () => {
		store().loadSchema(marked(), "/p/board.roadmap.json");
		main.states.phase = "passed";
		for (const nodeId of ["phase", "free"])
			expect(await setDone(nodeId)).toMatchObject({
				code: "plan_view_read_only",
			});
	});

	it("is not any roadmap in .roadraven: one of your own can be proven", async () => {
		store().loadSchema(makeSchema(), "/p/.roadraven/own.roadmap.json");
		expect(await setDone("phase")).toMatchObject({ code: "proof_required" });
		main.states.phase = "passed";
		expect(await setDone("phase")).toMatchObject({ ok: true });
	});

	it("keeps every check in force when an agent forges the mark", async () => {
		await handleAgentRequest("updateNodeMetadata", {
			nodeId: "goal",
			patch: { planView: true },
		});
		expect(await refreshProof()).toMatchObject([
			{ nodeId: "phase", state: "not-run" },
			{ nodeId: "files" },
		]);
		await applyStatusEvents([
			{ nodeId: "phase", status: "completed", lastEventAt: 1 },
		]);
		expect(statusOf("phase")).toBe("in-progress");
	});
});

describe("your own move", () => {
	it("asks before an unproven done and goes through otherwise", async () => {
		await changeStatus("phase", "completed");
		expect(statusOf("phase")).toBe("in-progress");
		expect(useProofStore.getState().pending).toMatchObject({
			nodeId: "phase",
			blockers: [{ state: "not-run" }],
		});
		await changeStatus("phase", "blocked");
		expect(statusOf("phase")).toBe("blocked");
	});
});
