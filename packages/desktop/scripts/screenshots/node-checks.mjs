// The pictures of node checks in screenshots/node-checks/: live.gif (an agent
// says done and is refused, you allow the command, the check passes, the next
// commit makes the proof old) and a card for each example in the README.
//
//   bun run screenshots:checks           (builds the package first)
//
// Everything in them happened: the built package holds the roadmap of a small
// git project, this script makes the tool calls an agent would, and the text
// on the left is what they answered. It has its own empty home folder, so
// nothing of yours is read or written. Needs git and ffmpeg, and for the pull
// request card `gh` signed in.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { writeGif } from "./gif.mjs";
import {
	around,
	asHtml,
	launch,
	openTree,
	ROOT,
} from "./plan-readers-shared.mjs";

const OUT = join(ROOT, "screenshots/node-checks");
const PORT = 48_760;

const WIDTH = 1100;
const HEIGHT = 500;
const TREE = { width: 660, height: 450 };

/** A merged pull request of this repository, for the card that waits for one. */
const MERGED = { pr: 72, title: "Show other tools' plans" };

const BASKET = `export const total = (items) =>
	items.reduce((sum, item) => sum + item.price, 0);
`;
const WITH_DELIVERY = `export const total = (items) => {
	const sum = items.reduce((all, item) => all + item.price, 0);
	return sum < 50 ? sum + 5 : sum;
};
`;
const TEST = `import assert from "node:assert";
import { test } from "node:test";
import { total } from "../src/basket.mjs";

test("a small order pays for delivery", () => {
	assert.equal(total([{ price: 20 }]), 25);
});
`;
const PAY_TEST = `import { test } from "node:test";

test("a declined card keeps the basket", () => {});
`;

/** A folder that is a git project, and the two commands the scenes need. */
function project(dir) {
	const git = (...args) =>
		execFileSync("git", args, { cwd: dir }).toString().trim();
	return {
		dir,
		git,
		write(path, text) {
			mkdirSync(dirname(join(dir, path)), { recursive: true });
			writeFileSync(join(dir, path), text);
		},
		commit(message) {
			git("add", "-A");
			git(
				"-c",
				"user.name=agent",
				"-c",
				"user.email=agent@example.invalid",
				"commit",
				"-qm",
				message,
			);
		},
	};
}

/** The built MCP server in that folder, called the way an agent's host does. */
async function connect(dir, home, port) {
	const server = spawn(
		"node",
		[join(ROOT, "plugins/claude-code/dist/index.js")],
		{
			cwd: dir,
			stdio: ["pipe", "pipe", "ignore"],
			env: {
				...process.env,
				HOME: home,
				USERPROFILE: home,
				LOCALAPPDATA: join(home, "local"),
				XDG_CONFIG_HOME: join(home, ".config"),
				ROADRAVEN_EVENT_PORT: String(port),
				ROADRAVEN_NO_OPEN: "1",
			},
		},
	);
	const waiting = new Map();
	let buffer = "";
	server.stdout.on("data", (chunk) => {
		const lines = (buffer + chunk).split("\n");
		buffer = lines.pop();
		for (const line of lines) {
			const message = JSON.parse(line);
			waiting.get(message.id)?.(message);
		}
	});
	const send = (message) =>
		server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	let id = 0;
	const request = (method, params) =>
		new Promise((resolve) => {
			waiting.set(++id, resolve);
			send({ id, method, params });
		});
	await request("initialize", {
		protocolVersion: "2025-06-18",
		capabilities: {},
		clientInfo: { name: "screenshots", version: "1" },
	});
	send({ method: "notifications/initialized" });
	return {
		/** The text an agent reads back, and whether the call was refused. */
		async call(name, args = {}) {
			const { result } = await request("tools/call", { name, arguments: args });
			return { text: result.content[0].text, refused: !!result.isError };
		},
		async stop() {
			server.stdin.end();
			server.kill();
			await new Promise((r) => server.once("exit", r));
		},
	};
}

/** A project with its server, its plan saved in it, and the tab showing it. */
async function stage(browser, work, name, port, goal, tasks, prepare) {
	const dir = join(work, name);
	mkdirSync(dir);
	const repo = project(dir);
	prepare(repo);
	const home = join(work, `home-${port}`);
	mkdirSync(home);
	const agent = await connect(dir, home, port);
	const ask = async (tool, args) =>
		JSON.parse((await agent.call(tool, args)).text);
	const root = (await ask("createRoadmap", { title: goal })).schema.nodes[0].id;
	await agent.call("renameNode", { nodeId: root, title: goal });
	for (const task of tasks)
		await agent.call("createNode", { parentId: root, ...task });
	await agent.call("saveFileAs", { path: join(dir, "roadmap.json") });
	const { browserUrl } = await ask("getEventApiStatus");
	const view = {
		reducedMotion: "reduce",
		viewport: { width: 1100, height: 700 },
		deviceScaleFactor: 2,
	};
	const tab = await openTree(browser, browserUrl, view, goal);
	return { repo, agent, tab };
}

/** The user's side: open the question from the status bar and say yes. */
async function allow(tab) {
	await tab.getByRole("button", { name: /needs? your OK/ }).click();
	await tab.getByRole("button", { name: "Allow", exact: true }).click();
}

const proofOn = (tab, title, text) =>
	tab
		.locator("foreignObject")
		.filter({ hasText: title })
		.filter({ hasText: text })
		.first()
		.waitFor({ timeout: 20_000 });

/** One card on its own, for the README. */
async function still(tab, title, file) {
	const card = tab.locator("foreignObject").filter({ hasText: title }).first();
	const { x, y, width, height } = await card.boundingBox();
	await tab.screenshot({
		clip: { x: x - 16, y: y - 16, width: width + 32, height: height + 32 },
		path: join(OUT, file),
	});
}

// ---- The GIF -------------------------------------------------------------

const STEPS = [
	"The agent says done. Refused.",
	"You allow the command, once.",
	"The check passes: done, with proof.",
	"The next commit makes the proof old.",
];

function frame(step, lines, shot) {
	const steps = STEPS.map(
		(text, i) =>
			`<li class="${i === step ? "now" : ""}"><b>${i + 1}</b>${text}</li>`,
	).join("");
	const log = lines
		.map(({ kind, text }) => `<p class="${kind}">${asHtml(text)}</p>`)
		.join("");
	return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;width:${WIDTH}px;height:${HEIGHT}px;background:#0c0b09;color:#eae6df;font-family:Inter,system-ui,sans-serif;display:flex}
.side{width:${WIDTH - TREE.width}px;box-sizing:border-box;border-right:1px solid #3a342c;background:#17140f}
header{height:50px;line-height:50px;font-size:20px;font-weight:600;color:#f0a742;padding-left:14px}
ol{list-style:none;margin:0;padding:0 14px}
li{font-size:17px;line-height:36px;color:#8f887c;white-space:nowrap}
li b{display:inline-block;width:22px;height:22px;line-height:22px;margin-right:10px;border-radius:50%;text-align:center;font-size:13px;background:#2c261e;color:#b9b1a3}
li.now{color:#fff3dc;font-weight:600}
li.now b{background:#f0a742;color:#17140f}
.log{margin:14px;padding:12px 14px;height:226px;box-sizing:border-box;border-radius:8px;background:#0c0b09;font:14px/1.5 ui-monospace,monospace;overflow:hidden}
.log p{margin:0 0 9px;overflow-wrap:anywhere}
.call{color:#ffe2ad}.no{color:#ff9d85}.yes{color:#a9d37f}
img{display:block;width:${TREE.width}px;height:${TREE.height}px}
</style><div class="side"><header>The agent</header><ol>${steps}</ol><div class="log">${log}</div></div>
<div><header>RoadRaven</header><img src="data:image/png;base64,${shot}"></div>`;
}

/** Photographs the tab over and over while `during` happens, then `hold` ms. */
async function film(tab, clip, step, lines, hold, during) {
	const moments = [];
	let end = Number.POSITIVE_INFINITY;
	const doing = Promise.resolve(during?.()).then(() => {
		end = Date.now() + hold;
	});
	while (Date.now() < end) {
		const at = Date.now();
		const shot = (await tab.screenshot({ clip })).toString("base64");
		moments.push({ at, html: frame(step, lines, shot) });
		await new Promise((r) => setTimeout(r, 60));
	}
	await doing;
	return moments.map((m, i) => ({
		html: m.html,
		ms: (moments[i + 1]?.at ?? Date.now()) - m.at,
	}));
}

/** A window of the tree's shape: `box` in its middle, or at its right edge. */
function windowOn(box, scale, right) {
	const width = TREE.width / scale;
	const height = TREE.height / scale;
	return {
		x: Math.round(box.x + (box.width - width) / (right ? 1 : 2)),
		y: Math.round(box.y + (box.height - height) / 2),
		width,
		height,
	};
}

/** What a tool answered: of checkNode's JSON the sentence, else its first line. */
function said({ text, refused }) {
	if (refused) return { kind: "no", text: text.split("\n")[0] };
	const next = text.startsWith("{") && JSON.parse(text).next;
	return { kind: "yes", text: next || text };
}

async function story(browser, { repo, agent, tab }, title) {
	const found = JSON.parse(
		(await agent.call("findNodes", { titleContains: title })).text,
	);
	const nodeId = found.nodes[0].node.id;
	await agent.call("updateNodeStatus", { nodeId, status: "active" });
	await proofOn(tab, title, "needs your OK");
	repo.write("src/basket.mjs", WITH_DELIVERY);
	repo.commit("Charge for delivery");
	const tree = windowOn((await around(tab)).clip, 1.5, true);
	const moments = [];
	const lines = [];
	const say = (kind, text) => lines.push({ kind, text });

	// 1. Done, says the agent.
	say("call", `updateNodeStatus("${title}", "done")`);
	moments.push(...(await film(tab, tree, 0, [...lines], 1200)));
	const first = await agent.call("updateNodeStatus", {
		nodeId,
		status: "done",
	});
	lines.push(said(first));
	moments.push(...(await film(tab, tree, 0, [...lines], 3600)));

	// 2. The question, and the yes.
	await tab.getByRole("button", { name: /needs? your OK/ }).click();
	const dialog = tab.getByRole("dialog");
	await dialog.waitFor();
	const box = await dialog.boundingBox();
	moments.push(...(await film(tab, windowOn(box, 1.3), 1, [...lines], 3600)));
	await tab.getByRole("button", { name: "Allow", exact: true }).click();
	await proofOn(tab, title, "not run");

	// 3. The check, and done again.
	lines.length = 0;
	say("call", `checkNode("${title}")`);
	moments.push(...(await film(tab, tree, 2, [...lines], 900)));
	lines.push(said(await agent.call("checkNode", { nodeId })));
	moments.push(...(await film(tab, tree, 2, [...lines], 1500)));
	say("call", `updateNodeStatus("${title}", "done")`);
	lines.push(
		said(await agent.call("updateNodeStatus", { nodeId, status: "done" })),
	);
	await proofOn(tab, title, "Proven at");
	moments.push(...(await film(tab, tree, 2, [...lines], 3200)));
	await still(tab, title, "tests-pass.png");

	// 4. Somebody commits something else.
	lines.length = 0;
	say("call", '$ git commit -m "Free delivery from 40"');
	moments.push(
		...(await film(tab, tree, 3, [...lines], 3600, async () => {
			repo.write("src/basket.mjs", WITH_DELIVERY.replace("50", "40"));
			repo.commit("Free delivery from 40");
			await proofOn(tab, title, "Proof is old");
		})),
	);
	await writeGif(
		browser,
		moments,
		{ width: WIDTH, height: HEIGHT },
		join(OUT, "live.gif"),
	);
}

// ---- The other two cards ---------------------------------------------------

/** Starts the task, does `work`, lets it run, and answers what checkNode said. */
async function check({ agent, tab }, title, work) {
	const { nodes } = JSON.parse(
		(await agent.call("findNodes", { titleContains: title })).text,
	);
	const nodeId = nodes[0].node.id;
	await agent.call("updateNodeStatus", { nodeId, status: "active" });
	work();
	await proofOn(tab, title, "needs your OK");
	await allow(tab);
	const { checks } = JSON.parse(
		(await agent.call("checkNode", { nodeId })).text,
	);
	process.stdout.write(
		`${title}: ${checks[0].state} ${checks[0].reason ?? ""}\n`,
	);
	return { nodeId, state: checks[0].state };
}

const work = mkdtempSync(join(tmpdir(), "checks-"));
mkdirSync(OUT, { recursive: true });
const browser = await launch();
const stages = [];
try {
	const shop = await stage(
		browser,
		work,
		"bike-shop",
		PORT,
		"Checkout",
		[
			{ title: "Delivery price", check: { run: ["node", "--test"] } },
			{ title: "Order receipt" },
		],
		(repo) => {
			repo.git("init", "-qb", "main");
			repo.write("src/basket.mjs", BASKET);
			repo.write("tests/basket.test.mjs", TEST);
			repo.commit("Basket");
		},
	);
	stages.push(shop);
	await story(browser, shop, "Delivery price");

	const pay = await stage(
		browser,
		work,
		"bike-shop-payments",
		PORT + 1,
		"Checkout",
		[
			{
				title: "Card payments",
				check: {
					run: ["node", "--test"],
					files: { unchanged: ["tests/acceptance/**"] },
				},
			},
		],
		(repo) => {
			repo.git("init", "-qb", "main");
			repo.write("tests/acceptance/pay.test.mjs", PAY_TEST);
			repo.commit("Acceptance tests");
		},
	);
	stages.push(pay);
	await check(pay, "Card payments", () => {
		pay.repo.write(
			"tests/acceptance/pay.test.mjs",
			PAY_TEST.replace('test("', 'test.skip("'),
		);
		pay.repo.commit("Card payments");
	});
	await proofOn(pay.tab, "Card payments", "Check failed");
	await still(pay.tab, "Card payments", "tests-untouched.png");

	const repository = "Shuffzord/RoadRaven";
	const { merge_commit_sha: merge } = JSON.parse(
		execFileSync("gh", ["api", `repos/${repository}/pulls/${MERGED.pr}`]),
	);
	const release = await stage(
		browser,
		work,
		"RoadRaven",
		PORT + 2,
		"RoadRaven",
		[{ title: MERGED.title, git: { pr: MERGED.pr }, check: { pr: "merged" } }],
		(repo) => {
			repo.git("clone", "-q", "--no-checkout", ROOT, ".");
			repo.git(
				"remote",
				"set-url",
				"origin",
				`https://github.com/${repository}.git`,
			);
			// The task starts on the commit before the merge.
			repo.git("checkout", "-q", "--detach", `${merge}^`);
		},
	);
	stages.push(release);
	const { nodeId } = await check(release, MERGED.title, () =>
		release.repo.git("checkout", "-q", "--detach", merge),
	);
	await release.agent.call("updateNodeStatus", { nodeId, status: "done" });
	await proofOn(release.tab, MERGED.title, "Proven at");
	await still(release.tab, MERGED.title, "pr-merged.png");
} finally {
	await browser.close();
	for (const { agent } of stages) await agent.stop();
	rmSync(work, { recursive: true, force: true });
}
