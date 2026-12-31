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
	const [question] = await tab.call("askApproval", asTab());
	expect(question.commands).toEqual(["grep -q yes done.txt"]);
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
			nodes: [{ id: "a", title: "A", status: "not-started" }],
		}),
	);
	await agent.call("openFile", { path });
	const updates = [{ nodeId: "a", check }];
	expect((await agent.request("updateNodes", { updates })).error).toMatchObject(
		{
			code: "plan_view_read_only",
			message: expect.stringContaining("plan files"),
		},
	);
	agent.send({ nodeId: "a", status: "completed" });
	agent.send({ nodeId: "a", status: "in-progress" });
	await vi.waitFor(
		async () =>
			expect((await agent.call("getNode", { nodeId: "a" })).node.status).toBe(
				"in-progress",
			),
		5000,
	);
	const onto = { path: join(folder, "other.roadmap.json") };
	expect((await agent.request("saveFileAs", onto)).error?.code).toBe(
		"plan_view_read_only",
	);
});
