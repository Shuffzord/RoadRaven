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
const check = { run: ["grep", "-q", "yes", "done.txt"] };
const done = () =>
	agent.request("updateNodeStatus", { nodeId, status: "completed" });

/** The check as a tab asks about it. */
const asTab = () => ({
	filePath: join(sandbox.workspace, "plan.json"),
	targets: [{ nodeId, check, done: false }],
});

async function answerApproval(yes: boolean) {
	const from = tab.frames.length;
	const approving = tab.call("approveChecks", asTab());
	const question = await tab.next((f) => f.method === "browser.confirm", from);
	tab.send({ type: "response", id: question.id, result: { yes } });
	return { question, answer: await approving };
}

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
	await Promise.all([agent.close(), tab.close()]);
	await host.stop();
	resetStore();
	useEventLogStore.setState({ rows: [] });
	resetSaveFile();
	resetRefMap();
	vi.unstubAllEnvs();
	sandbox.remove();
});

it("refuses done until the tab allowed the command and it passed", async () => {
	expect((await done()).error?.code).toBe("proof_required");
	const { question, answer } = await answerApproval(true);
	expect(question.params).toMatchObject({
		yes: "Allow",
		detail: expect.stringContaining("grep -q yes done.txt"),
	});
	expect(answer).toEqual({ approved: true });
	expect((await done()).error?.code).toBe("proof_required");
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		mayBeDone: true,
	});
	expect((await done()).error).toBeUndefined();
	expect(await tab.call("getCheckStates", asTab())).toMatchObject([
		{ nodeId, state: "passed" },
	]);
});

it("takes a no, and a tab that goes away, for a no", async () => {
	expect((await answerApproval(false)).answer).toEqual({ approved: false });
	const from = tab.frames.length;
	tab.send({
		type: "request",
		id: "x",
		method: "approveChecks",
		params: asTab(),
	});
	await tab.next((f) => f.method === "browser.confirm", from);
	await tab.close();
	expect(await agent.call("checkNode", { nodeId })).toMatchObject({
		checks: [{ state: "needs-approval" }],
	});
});

it("gives an agent no way to ask for or answer the approval", async () => {
	for (const method of ["approveChecks", "browser.confirm", "acceptUnproven"])
		expect((await agent.request(method, asTab())).error?.code).toBe(
			"unknown_tool",
		);
	expect(tab.frames.some((f) => f.method === "browser.confirm")).toBe(false);
});

it("refuses a check on a view of another tool's plan files", async () => {
	const folder = join(sandbox.workspace, ".roadraven");
	mkdirSync(folder);
	const path = join(folder, "plans.roadmap.json");
	writeFileSync(
		path,
		JSON.stringify({
			version: "1.0",
			title: "Plans",
			nodes: [{ id: "a", title: "A", status: "not-started" }],
		}),
	);
	await agent.call("openFile", { path });
	const updates = [{ nodeId: "a", check }];
	expect((await agent.request("updateNodes", { updates })).error).toMatchObject(
		{ code: "invalid_input", message: expect.stringContaining("plan files") },
	);
});
