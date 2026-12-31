// The before-and-after pictures of the plan readers: for each sample in
// samples/fixtures/plans, the files on the left and the same plan in
// RoadRaven's browser tab on the right, written to screenshots/plan-readers/.
//
//   bun run screenshots:plans            (builds the package first)
//
// It runs the built `serve --no-open` on a copy of the sample, with its own
// empty home folder, so nothing of yours is read or written.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const SAMPLES = join(ROOT, "samples/fixtures/plans");
const OUT = join(ROOT, "screenshots/plan-readers");
const BIN = join(ROOT, "plugins/claude-code/dist/index.js");
const PORT = 48_700;

// The files shown on the left: the ones that carry structure and status.
const TOOLS = [
	{
		id: "spec-kit",
		name: "spec-kit",
		show: ["specs/002-checkout/tasks.md", "specs/003-accounts/tasks.md"],
	},
	{
		id: "gsd",
		name: "GSD",
		show: [".planning/ROADMAP.md", ".planning/STATE.md"],
	},
	{
		id: "bmad",
		name: "BMAD",
		show: [
			"_bmad-output/implementation-artifacts/sprint-status.yaml",
			"_bmad-output/implementation-artifacts/2-2-card-payments.md",
		],
	},
	{
		id: "task-master",
		name: "Task Master",
		show: [".taskmaster/tasks/tasks.json"],
	},
	{
		id: "backlog",
		name: "Backlog.md",
		show: [
			"backlog/config.yml",
			"backlog/tasks/task-3 - Card-payments.md",
			"backlog/milestones/m-1 - Spring launch.md",
		],
	},
	{ id: "checklist", name: "Markdown checklists", show: ["TODO.md"] },
];

const LINES_PER_PICTURE = 34;

const asHtml = (text) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Task Master's JSON is long: one line per task and subtask says as much. */
const compact = (text) => {
	const lines = [];
	for (const task of JSON.parse(text).master.tasks) {
		lines.push(`{ "id": ${task.id}, "title": "${task.title}",`);
		lines.push(`  "status": "${task.status}" }`);
		for (const sub of task.subtasks ?? [])
			lines.push(`    ${sub.id} ${sub.title}: ${sub.status}`);
	}
	return lines.join("\n");
};

function filesColumn(tool, dir, total) {
	const each = Math.floor(LINES_PER_PICTURE / tool.show.length);
	const blocks = tool.show.map((path) => {
		let text = readFileSync(join(dir, path), "utf-8").trimEnd();
		if (path.endsWith("tasks.json")) text = compact(text);
		const lines = text.split("\n");
		const cut =
			lines.slice(0, each).join("\n") + (lines.length > each ? "\n…" : "");
		return `<h2>${asHtml(path)}</h2><pre>${asHtml(cut)}</pre>`;
	});
	const more = total - tool.show.length;
	if (more > 0)
		blocks.push(`<p>and ${more} more file${more > 1 ? "s" : ""}</p>`);
	return blocks.join("");
}

const page = (tool, files, shot) => `<!doctype html><meta charset="utf-8">
<style>
body{margin:0;background:#0d0b0a;color:#e8e2d6;font:14px system-ui,sans-serif;width:1040px}
main{display:flex;gap:12px;padding:12px;align-items:stretch}
section{background:#17130f;border:1px solid #2e2720;border-radius:10px;padding:12px;min-width:0}
#files{width:310px;flex:none}#tab{flex:1;display:flex;flex-direction:column}
h1{font-size:15px;margin:0 0 10px;color:#f0a83c}
h2{font:12px ui-monospace,monospace;color:#9d9384;margin:12px 0 4px;overflow-wrap:anywhere}
pre{font:12px/1.45 ui-monospace,monospace;margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
p{color:#9d9384;margin:12px 0 0}
img{width:100%;margin:auto}
</style>
<main><section id="files"><h1>${tool.name}: the files</h1>${files}</section>
<section id="tab"><h1>RoadRaven, in the browser</h1><img src="data:image/png;base64,${shot}"></section></main>`;

async function until(found, what) {
	for (let i = 0; i < 150; i++) {
		const value = found();
		if (value) return value;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`no ${what}`);
}

/** The tree in the tab, left to right, cut to its cards. */
async function shootTab(browser, url) {
	const tab = await browser.newPage({
		viewport: { width: 1000, height: 1100 },
		deviceScaleFactor: 2,
		colorScheme: "dark",
	});
	await tab.goto(url);
	// The tab draws only the cards in view, so wait for the tree, not for one.
	await tab.getByText("bike-shop plans").first().waitFor();
	await tab.getByRole("button", { name: "LR", exact: true }).click();
	await tab.getByRole("button", { name: "Collapse sidebar" }).click();
	await tab.waitForTimeout(600);
	await tab.getByRole("button", { name: "Fit", exact: true }).click();
	await tab.waitForTimeout(1200);
	const boxes = await tab
		.locator("foreignObject")
		.evaluateAll((cards) =>
			cards.map((c) => c.firstElementChild.getBoundingClientRect().toJSON()),
		);
	const left = Math.min(...boxes.map((b) => b.left)) - 16;
	const top = Math.min(...boxes.map((b) => b.top)) - 16;
	const clip = {
		x: left,
		y: top,
		width: Math.max(...boxes.map((b) => b.right)) + 16 - left,
		height: Math.max(...boxes.map((b) => b.bottom)) + 16 - top,
	};
	const shot = await tab.screenshot({ clip });
	await tab.close();
	return { shot: shot.toString("base64"), cards: boxes.length };
}

async function picture(browser, tool, port) {
	const work = mkdtempSync(join(tmpdir(), "plan-shot-"));
	// The folder's name is the title of the tree.
	const dir = join(work, "bike-shop");
	cpSync(join(SAMPLES, tool.id), dir, { recursive: true });
	const home = join(work, "home");
	mkdirSync(home);
	const server = spawn(
		"node",
		[BIN, "serve", "--no-open", "--port", String(port)],
		{
			cwd: dir,
			env: {
				...process.env,
				HOME: home,
				USERPROFILE: home,
				LOCALAPPDATA: join(home, "local"),
				XDG_CONFIG_HOME: join(home, ".config"),
			},
		},
	);
	let log = "";
	server.stderr.on("data", (d) => {
		log += d;
	});
	try {
		const url = await until(
			() => /(http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+)/.exec(log)?.[1],
			`address from serve in ${tool.id}: ${log}`,
		);
		const total = Number(/Following (\d+) plan files/.exec(log)?.[1]);
		const { shot, cards } = await shootTab(browser, url);
		const out = await browser.newPage({
			viewport: { width: 1040, height: 200 },
			deviceScaleFactor: 1.7,
		});
		await out.setContent(page(tool, filesColumn(tool, dir, total), shot));
		await out.screenshot({ path: join(OUT, `${tool.id}.png`), fullPage: true });
		await out.close();
		process.stdout.write(`${tool.id}: ${total} files, ${cards} cards\n`);
	} finally {
		server.kill("SIGINT");
		await new Promise((r) => server.once("exit", r));
		rmSync(work, { recursive: true, force: true });
	}
}

mkdirSync(OUT, { recursive: true });
// CHROMIUM_PATH: a browser already installed, instead of Playwright's own.
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH || undefined,
});
try {
	for (const [i, tool] of TOOLS.entries())
		await picture(browser, tool, PORT + i);
} finally {
	await browser.close();
}
