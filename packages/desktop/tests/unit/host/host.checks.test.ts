// Node checks in browser mode (docs/node-proof.md): the host runs them, a tab
// is asked for the approval, and an agent is refused without proof. The host
// from source, as host.test.ts starts it.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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

import { findProgram } from "../../../src/bun/checks/programs";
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
let tab: Peer;
let nodeId: string;

const git = (...args: string[]) =>
	execFileSync("git", args, { cwd: sandbox.workspace });
const saysYes =
	"process.exit(require('fs').readFileSync('done.txt','utf8').includes('yes')?0:1)";
const check = { run: ["node", "-e", saysYes] };
const done = () =>
	agent.request("updateNodeStatus", { nodeId, status: "completed" });

/** The check as a tab asks about it. */
const asTab = () => ({
	filePath: join(sandbox.workspace, "plan.json"),
	targets: [{ nodeId, check, done: false }],
});

/** A host, an agent and a tab. */
async function connectAll() {
	host = await startHost({
		webDir: sandbox.webDir,
		workspaceDir: sandbox.workspace,
		version: "0.9.5",
		port: 0,
		userSpecifiedPort: true,
		log: () => undefined,
	});
	agent = await connect(
		JSON.parse(readFileSync(getSentinelPath(), "utf-8")).url,
	);
	const token = new URL(host.browserUrl).searchParams.get("t");
	tab = await connect(`ws://127.0.0.1:${host.port}/rpc?t=${token}`, {
		origin: `http://127.0.0.1:${host.port}`,
	});
	await tab.call("browser.hello");
}

async function stopAll() {
	await Promise.all([agent.close(), tab.close()]);
	await host.stop();
	resetStore();
	useEventLogStore.setState({ rows: [] });
	resetSaveFile();
	resetRefMap();
}

/** What a new process has: the files, and nothing of the last one's memory. */
async function restart() {
	await stopAll();
	await connectAll();
	await agent.call("openFile", { path: join(sandbox.workspace, "plan.json") });
}

// Many real git processes: 2 s alone, over the default 5 s on a busy machine.
vi.setConfig({ testTimeout: 15_000 });

beforeEach(async () => {
	for (const key of Object.keys(process.env))
		if (key.startsWith("GIT_")) delete process.env[key];
	sandbox = makeSandbox();
	git("init", "-q");
	git("config", "user.email", "t@example.com");
	git("config", "user.name", "t");
	writeFileSync(join(sandbox.workspace, "done.txt"), "yes");
	git("add", "-A");
	git("commit", "-qm", "init");
	await connectAll();
	const { schema } = await agent.call("createRoadmap", { title: "Plan" });
	({ nodeId } = await agent.call("createNode", {
		parentId: schema.nodes[0].id,
		title: "Phase",
		check,
	}));
	await agent.call("saveFileAs", {
		path: join(sandbox.workspace, "plan.json"),
	});
});

afterEach(async () => {
	await stopAll();
	vi.unstubAllEnvs();
	await sandbox.remove();
});

it("refuses done until the tab allowed the command and it passed", async () => {
	expect((await done()).error?.code).toBe("proof_required");
	const [question] = await tab.call("askApproval", asTab());
	expect(question.commands).toEqual([`node -e "${saysYes}"`]);
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		checks: [{ state: "needs-approval" }],
	});
	expect(await tab.call("allowChecks", { id: question.id })).toEqual({
		ok: true,
	});
	expect((await done()).error?.code).toBe("proof_required");
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		mayBeDone: true,
	});
	expect((await done()).error).toBeUndefined();
	expect(await tab.call("getCheckStates", asTab())).toMatchObject([
		{ nodeId, state: "passed" },
	]);
});

/** The phase is allowed, started, committed and has passed. */
async function pass() {
	await agent.call("updateNodeStatus", { nodeId, status: "building" });
	const [question] = await tab.call("askApproval", asTab());
	await tab.call("allowChecks", { id: question.id });
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		mayBeDone: true,
	});
}

it("finishes nothing on a pass that a later edit, not committed, would break", async () => {
	await pass();
	writeFileSync(join(sandbox.workspace, "done.txt"), "no");
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		mayBeDone: false,
		checks: [{ reason: expect.stringContaining("uncommitted changes") }],
	});
	expect((await done()).error?.code).toBe("proof_required");
	const updates = [{ nodeId, status: "completed" }];
	expect((await agent.request("updateNodes", { updates })).error?.code).toBe(
		"batch_validation_failed",
	);
	agent.send({ nodeId, status: "completed" });
	await new Promise((after) => setTimeout(after, 500));
	const { node } = await agent.call("getNode", { nodeId });
	expect(node.status).toBe("building");
	git("checkout", "done.txt");
	expect((await done()).error).toBeUndefined();
});

it("finishes nothing on a stored pass after a restart either, while files are edited", async () => {
	await pass();
	await restart();
	// As committed, the stored pass counts in a new host as well.
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		mayBeDone: true,
	});
	writeFileSync(join(sandbox.workspace, "done.txt"), "no");
	await restart();
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		mayBeDone: false,
		checks: [{ reason: expect.stringContaining("uncommitted changes") }],
	});
	expect((await done()).error?.code).toBe("proof_required");
	git("checkout", "done.txt");
	expect((await done()).error).toBeUndefined();
});

it.each([
	[
		"saved and opened again",
		async () => {
			await agent.call("saveFile", {});
			await agent.call("createRoadmap", { title: "Other" });
			await agent.call("openFile", {
				path: join(sandbox.workspace, "plan.json"),
			});
		},
	],
	["the host restarted", restart],
])("keeps a started task under its check after a reset, %s", async (_, again) => {
	const { nodeId: task } = await agent.call("createNode", {
		parentId: nodeId,
		title: "Task",
	});
	const set = (status: string) =>
		agent.request("updateNodeStatus", { nodeId: task, status });
	await set("building");
	expect((await set("not-started")).error).toBeUndefined();
	await again();
	const { node } = await agent.call("getNode", { nodeId: task });
	expect(node.status).toBe("not-started");
	const { schema } = await agent.call("getRoadmap", {});
	const away = { nodeId: task, newParentId: schema.nodes[0].id };
	expect((await agent.request("moveNode", away)).error?.code).toBe(
		"check_locked",
	);
	expect((await set("completed")).error?.code).toBe("proof_required");
});

it("asks the orchestrator about a changed test, and proves it after the answer", async () => {
	const { workspace } = sandbox;
	const commit = (text: string) => {
		writeFileSync(join(workspace, "done.txt"), text);
		git("commit", "-qam", text);
	};
	const guarded = { ...check, files: { unchanged: ["done.txt"] } };
	await agent.call("updateNodes", { updates: [{ nodeId, check: guarded }] });
	await agent.call("updateNodeStatus", { nodeId, status: "building" });
	const target = { nodeId, check: guarded, done: false };
	const [question] = await tab.call("askApproval", {
		...asTab(),
		targets: [target],
	});
	await tab.call("allowChecks", { id: question.id });
	const ask = (extra = {}) => agent.call("checkNode", { nodeId, ...extra });

	commit("yes, but corrected");
	expect(await ask()).toMatchObject({
		mayBeDone: false,
		checks: [{ state: "failed", changedFiles: ["done.txt"] }],
		next: expect.stringContaining("the orchestrator of this plan decides"),
	});
	expect(await ask({ correction: "The old text was a typo." })).toMatchObject({
		mayBeDone: true,
	});
	commit("yes, changed once more");
	expect(await ask()).toMatchObject({
		mayBeDone: false,
		checks: [{ changedFiles: ["done.txt"] }],
	});
	commit("no");
	// This change was not asked about yet, so no answer can cover it.
	expect(
		(await agent.request("checkNode", { nodeId, correction: "Trust me." }))
			.error,
	).toMatchObject({ code: "invalid_input" });
	expect(await ask()).toMatchObject({
		checks: [{ changedFiles: ["done.txt"] }],
	});
	expect(await ask({ correction: "Trust me." })).toMatchObject({
		mayBeDone: false,
		checks: [{ state: "failed", exitCode: 1 }],
	});
	expect((await done()).error?.code).toBe("proof_required");
});

// The slow git is a shell script.
it.skipIf(process.platform === "win32")(
	"has no git running any more when it has stopped",
	async () => {
		await pass();
		const log = join(sandbox.base, "git.log");
		const slow = `#!/bin/sh\necho start >> "${log}"\nsleep 0.2\n"${findProgram("git")}" "$@"\ncode=$?\necho end >> "${log}"\nexit $code\n`;
		writeFileSync(join(sandbox.base, "git"), slow, { mode: 0o755 });
		vi.stubEnv("PATH", `${sandbox.base}:${process.env.PATH}`);
		// Its answer does not wait for the cards, which ask git once more.
		await agent.call("checkNode", { nodeId });
		await host.stop();
		const lines = readFileSync(log, "utf-8").trim().split("\n");
		const count = (word: string) => lines.filter((l) => l === word).length;
		expect(count("start")).toBeGreaterThan(0);
		expect(count("end")).toBe(count("start"));
	},
);

it("opens a roadmap with a foreign check key, and saves it as it was", async () => {
	const path = join(sandbox.workspace, "foreign.json");
	const foreign = ["manual", { owner: "QA" }, ["a"], 7, null];
	const nodes = foreign.map((value, i) => ({
		id: `n${i}`,
		title: "A",
		status: "not-started",
		check: value,
	}));
	const save = (list: object[]) =>
		writeFileSync(
			path,
			JSON.stringify({ version: "1.0", title: "F", nodes: list }),
		);
	save(nodes);
	await agent.call("openFile", { path });
	// It guards nothing.
	await agent.call("updateNodeStatus", { nodeId: "n0", status: "completed" });
	await agent.call("renameNode", { nodeId: "n1", title: "B" });
	await agent.call("saveFile", {});
	const saved = JSON.parse(readFileSync(path, "utf-8"));
	expect(saved.nodes[1].title).toBe("B");
	expect(saved.nodes.map((n: { check: unknown }) => n.check)).toEqual(foreign);
	// A check of ours with a mistake in it is still reported.
	save([{ ...nodes[0], check: { run: "bun run test" } }]);
	expect((await agent.request("openFile", { path })).error).toBeDefined();
});

it("does not close a stage when a done phase's test was changed since", async () => {
	const guarded = { ...check, files: { unchanged: ["done.txt"] } };
	await agent.call("updateNodes", { updates: [{ nodeId, check: guarded }] });
	await agent.call("updateNodeStatus", { nodeId, status: "building" });
	const targets = [{ nodeId, check: guarded, done: false }];
	const [question] = await tab.call("askApproval", { ...asTab(), targets });
	await tab.call("allowChecks", { id: question.id });
	await agent.call("checkNode", { nodeId });
	expect((await done()).error).toBeUndefined();

	writeFileSync(join(sandbox.workspace, "done.txt"), "yes, weaker");
	git("commit", "-qam", "next phase");
	const stage = (await agent.call("getRoadmap", {})).schema.nodes[0].id;
	expect(await agent.call("checkNode", { nodeId: stage })).toMatchObject({
		mayBeDone: false,
		checks: [{ nodeId, changedFiles: ["done.txt"] }],
		next: expect.stringContaining(`nodeId: "${nodeId}"`),
	});
	const close = () =>
		agent.request("updateNodeStatus", { nodeId: stage, status: "completed" });
	expect((await close()).error?.code).toBe("proof_required");
	await agent.call("checkNode", { nodeId, correction: "It had a typo." });
	expect((await close()).error).toBeUndefined();
});

it("saves no other roadmap over one whose checks are in force", async () => {
	const path = join(sandbox.workspace, "plan.json");
	const over = async () => {
		await agent.call("createRoadmap", { title: "Empty" });
		return (await agent.request("saveFileAs", { path })).error?.code;
	};
	await agent.call("updateNodeStatus", { nodeId, status: "building" });
	await agent.call("saveFileAs", { path }); // itself is fine
	expect(await over()).toBe("check_locked");
	expect(readFileSync(path, "utf-8")).toContain(nodeId);
	await agent.call("openFile", { path });
	expect(await agent.call("getNode", { nodeId })).toMatchObject({
		node: { check: { locked: true } },
	});
	// Also when the file was written by hand and only its status says so.
	const byHand = JSON.parse(readFileSync(path, "utf-8"));
	byHand.nodes[0].children[0].check = check;
	writeFileSync(path, JSON.stringify(byHand));
	expect(await over()).toBe("check_locked");
	// Or the status of a task below, on which work began.
	byHand.nodes[0].children[0].status = "not-started";
	byHand.nodes[0].children[0].children = [
		{ id: "task", title: "Task", status: "building" },
	];
	writeFileSync(path, JSON.stringify(byHand));
	expect(await over()).toBe("check_locked");
});

it("has a start in the file before anything else can be opened", async () => {
	const path = join(sandbox.workspace, "plan.json");
	const { nodeId: task } = await agent.call("createNode", {
		parentId: nodeId,
		title: "Task",
	});
	await agent.call("saveFile", {});
	await agent.call("updateNodeStatus", { nodeId: task, status: "building" });
	await agent.call("saveFileAs", { path: join(sandbox.workspace, "b.json") });
	await agent.call("openFile", { path });
	await agent.call("updateNodeStatus", { nodeId: task, status: "not-started" });
	const { schema } = await agent.call("getRoadmap", {});
	const away = { nodeId: task, newParentId: schema.nodes[0].id };
	expect((await agent.request("moveNode", away)).error?.code).toBe(
		"check_locked",
	);
});

it("gives an agent no way to ask for or answer the approval", async () => {
	for (const method of ["askApproval", "allowChecks", "acceptUnproven"])
		expect((await agent.request(method, asTab())).error?.code).toBe(
			"unknown_tool",
		);
});

it("lets no check and no done claim onto a view of another tool's plan files", async () => {
	const folder = join(sandbox.workspace, ".roadraven");
	mkdirSync(folder);
	const path = join(folder, "plans.roadmap.json");
	writeFileSync(
		path,
		JSON.stringify({
			version: "1.0",
			title: "Plans",
			nodes: [
				{
					id: "root",
					title: "Plans",
					status: "not-started",
					metadata: { planView: true },
					children: [{ id: "a", title: "A", status: "not-started" }],
				},
			],
		}),
	);
	// A roadmap of your own is not saved over it.
	expect((await agent.request("saveFileAs", { path })).error?.code).toBe(
		"plan_view_read_only",
	);
	await agent.call("openFile", { path });
	const updates = [{ nodeId: "a", check }];
	expect((await agent.request("updateNodes", { updates })).error).toMatchObject(
		{
			code: "plan_view_read_only",
			message: expect.stringContaining("plan files"),
		},
	);
});
