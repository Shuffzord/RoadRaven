#!/usr/bin/env node
// First-minute trial for browser mode: what a stranger on a clean machine gets
// from `npx @roadraven/mcp` with no RoadRaven desktop app installed.
//
//   node first-minute-trial.mjs --tarball <roadraven-mcp-x.y.z.tgz> [--json out.json]
//
// It starts the packed npm tarball with `npx` from an empty directory, with an
// empty npm cache and an empty user data folder, talks to it as an MCP client
// over stdio, opens the page it serves in a real browser and waits for a node
// to change status on the canvas. Every step is timed from the moment `npx`
// is spawned. Run by .github/workflows/browser-mode.yml on macOS, Windows and
// Linux. The result says whether the whole trial stayed within the 60 s
// target (`withinTarget`); the exit code is 1 only when a step fails or the
// trial takes over 3 minutes, so a slow runner's npm download cannot turn a
// working build red.
//
// Plain Node on purpose (no Bun, no repo install): the runner that measures a
// clean machine must not need the project's toolchain. The MCP client below is
// the few lines of JSON-RPC the trial needs, not the SDK, for the same reason.
//
// TRIAL_CHROMIUM names a Chromium already on the machine, for a harness whose
// Playwright version has no matching browser download.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

const TARGET_MS = 60_000;
const LIMIT_MS = 180_000;
const EXPECTED_TOOLS = 23;
const NODE_TITLE = "Ship browser mode";

/** The smallest MCP stdio client: newline-delimited JSON-RPC 2.0. */
function mcpClient(child) {
	let nextId = 1;
	const pending = new Map();
	const settle = (msg) => {
		const waiter = pending.get(msg.id);
		pending.delete(msg.id);
		if (msg.error) waiter?.reject(new Error(JSON.stringify(msg.error)));
		else waiter?.resolve(msg.result);
	};
	// Anything on stdout that is not MCP JSON breaks a real client too.
	createInterface({ input: child.stdout }).on("line", (line) => {
		settle(JSON.parse(line));
	});
	child.on("exit", (code) => {
		for (const waiter of pending.values()) {
			waiter.reject(new Error(`the server exited with code ${code}`));
		}
		pending.clear();
	});
	const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
	const request = (method, params) =>
		new Promise((res, rej) => {
			const id = nextId++;
			pending.set(id, { resolve: res, reject: rej });
			send({ jsonrpc: "2.0", id, method, params });
		});
	return {
		async initialize() {
			await request("initialize", {
				protocolVersion: "2025-06-18",
				capabilities: {},
				clientInfo: { name: "first-minute-trial", version: "1" },
			});
			send({ jsonrpc: "2.0", method: "notifications/initialized" });
		},
		listTools: () => request("tools/list", {}),
		async call(name, args = {}) {
			const result = await request("tools/call", { name, arguments: args });
			const text = result.content[0].text;
			if (result.isError) throw new Error(`${name}: ${text}`);
			return JSON.parse(text);
		},
	};
}

/** A clean machine: empty user data folder, empty npm cache, empty project. */
function cleanMachine() {
	const root = mkdtempSync(join(tmpdir(), "roadraven-trial-"));
	const home = join(root, "home");
	const work = join(root, "project");
	const cache = join(root, "npm-cache");
	for (const dir of [home, work, cache]) mkdirSync(dir, { recursive: true });
	return {
		root,
		work,
		env: {
			...process.env,
			HOME: home,
			USERPROFILE: home,
			XDG_CONFIG_HOME: join(home, ".config"),
			LOCALAPPDATA: join(home, "AppData", "Local"),
			APPDATA: join(home, "AppData", "Roaming"),
			npm_config_cache: cache,
			npm_config_update_notifier: "false",
			// The trial looks through its own browser.
			ROADRAVEN_NO_OPEN: "1",
		},
	};
}

/** `npx` on the tarball. From the registry the same is `npx -y @roadraven/mcp`. */
function startServer(tarball, machine) {
	const child = spawn(`npx -y --package "${tarball}" roadraven-mcp`, {
		cwd: machine.work,
		env: machine.env,
		shell: true,
		stdio: ["pipe", "pipe", "pipe"],
	});
	let stderr = "";
	child.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	child.on("exit", (code) => {
		if (code) process.stderr.write(`server exited with ${code}\n${stderr}\n`);
	});
	return child;
}

/** The agent's side: tools listed, a roadmap and a node made. Returns the node id. */
async function agentCreatesNode(mcp, mark) {
	await mcp.initialize();
	mark("npx installed the package and the MCP server answered");

	const { tools } = await mcp.listTools();
	if (tools.length !== EXPECTED_TOOLS) {
		throw new Error(`expected ${EXPECTED_TOOLS} tools, got ${tools.length}`);
	}
	mark(`${tools.length} tools listed`);

	await mcp.call("createRoadmap", { title: "First minute" });
	const roadmap = await mcp.call("getRoadmap");
	const { nodeId } = await mcp.call("createNode", {
		parentId: roadmap.schema.nodes[0].id,
		title: NODE_TITLE,
	});
	mark("roadmap and node created (no app_not_running)");
	return nodeId;
}

async function browserUrlOf(mcp) {
	const status = await mcp.call("getEventApiStatus");
	if (status.mode !== "browser") {
		throw new Error(
			`getEventApiStatus did not report browser mode: ${JSON.stringify(status)}`,
		);
	}
	return status.browserUrl;
}

async function launchBrowser() {
	const { chromium } = await import("@playwright/test");
	const executablePath = process.env.TRIAL_CHROMIUM;
	return chromium.launch(executablePath ? { executablePath } : {});
}

/** The human's side: the tab shows the node, then shows its status change. */
async function tabShowsStatusChange(browser, url, nodeId, mcp, mark) {
	const page = await browser.newPage();
	const errors = [];
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	page.on("pageerror", (e) => errors.push(String(e)));
	// The console says only "Failed to load resource"; this names it.
	page.on("response", (r) => {
		if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
	});

	await page.goto(url);
	const card = page.locator(`[data-source-id="${nodeId}"]`);
	await card.waitFor({ state: "visible", timeout: 30_000 });
	mark("browser tab shows the tree");

	const before = await card.getAttribute("data-status-category");
	await mcp.call("updateNodeStatus", { nodeId, status: "active" });
	await page
		.locator(
			`[data-source-id="${nodeId}"]:not([data-status-category="${before}"])`,
		)
		.waitFor({ state: "visible", timeout: 10_000 });
	mark("node changed status on the canvas");

	if (errors.length > 0) {
		throw new Error(`browser console errors: ${errors.join(" | ")}`);
	}
}

async function runTrial(tarball, machine, browser, mark) {
	const child = startServer(tarball, machine);
	try {
		const mcp = mcpClient(child);
		const nodeId = await agentCreatesNode(mcp, mark);
		const url = await browserUrlOf(mcp);
		await tabShowsStatusChange(browser, url, nodeId, mcp, mark);
		return null;
	} catch (err) {
		return String(err);
	} finally {
		await browser.close();
		child.stdin.end();
		child.kill();
	}
}

/** Every step passed, in `limitMs` or less. */
function within(limitMs, totalMs, failure) {
	return failure === null && totalMs <= limitMs;
}

function report(steps, failure, jsonPath) {
	const totalMs = steps.length > 0 ? steps[steps.length - 1].ms : 0;
	const result = {
		ok: within(LIMIT_MS, totalMs, failure),
		withinTarget: within(TARGET_MS, totalMs, failure),
		platform: process.platform,
		arch: process.arch,
		node: process.version,
		totalMs,
		targetMs: TARGET_MS,
		steps,
		failure,
	};
	if (jsonPath) writeFileSync(jsonPath, `${JSON.stringify(result, null, 2)}\n`);
	process.stdout.write(`${JSON.stringify(result)}\n`);
	return result.ok;
}

const { values: args } = parseArgs({
	options: { tarball: { type: "string" }, json: { type: "string" } },
});
if (!args.tarball) {
	process.stderr.write(
		"usage: first-minute-trial.mjs --tarball <file.tgz> [--json out.json]\n",
	);
	process.exit(2);
}

const machine = cleanMachine();
const steps = [];
// The browser is the harness's own tool: it is up before the clock starts.
const browser = await launchBrowser();
const started = Date.now();
const mark = (name) => {
	const ms = Date.now() - started;
	steps.push({ name, ms });
	process.stderr.write(`  ${String(ms).padStart(6)} ms  ${name}\n`);
};
const failure = await runTrial(resolve(args.tarball), machine, browser, mark);
const ok = report(steps, failure, args.json);
try {
	rmSync(machine.root, { recursive: true, force: true, maxRetries: 3 });
} catch {
	// Windows can hold the npx cache open for a moment; the runner is thrown away.
}
process.exit(ok ? 0 : 1);
