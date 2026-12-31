// The before-and-after pictures of the plan readers: for each sample in
// samples/fixtures/plans, the files on the left and the same plan in
// RoadRaven's browser tab on the right, written to screenshots/plan-readers/.
//
//   bun run screenshots:plans            (builds the package first)
//
// It runs the built `serve --no-open` on a copy of the sample, with its own
// empty home folder, so nothing of yours is read or written.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	around,
	asHtml,
	excerpt,
	launch,
	openTree,
	ROOT,
	serveSample,
} from "./plan-readers-shared.mjs";

const OUT = join(ROOT, "screenshots/plan-readers");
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
		// The task in progress, with its subtasks; the file is long for a picture.
		windows: [
			[null, 0, 9],
			['"title": "Card payments"', 2, 27],
		],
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

/** Each file as it is on disk, cut to fit, with "…" where lines are left out. */
function filesColumn(tool, dir, total) {
	const each = Math.floor(LINES_PER_PICTURE / tool.show.length);
	const blocks = tool.show.map((path) => {
		const text = readFileSync(join(dir, path), "utf-8");
		const lines = excerpt(text, tool.windows ?? [[null, 0, each]]);
		return `<h2>${asHtml(path)}</h2><pre>${asHtml(lines.join("\n"))}</pre>`;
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
pre{font:12px/1.45 ui-monospace,monospace;margin:0;tab-size:2;white-space:pre-wrap;overflow-wrap:anywhere}
p{color:#9d9384;margin:12px 0 0}
img{width:100%;margin:auto}
</style>
<main><section id="files"><h1>${tool.name}: the files</h1>${files}</section>
<section id="tab"><h1>RoadRaven, in the browser</h1><img src="data:image/png;base64,${shot}"></section></main>`;

async function picture(browser, tool, port) {
	const sample = await serveSample(tool.id, port);
	try {
		const tab = await openTree(browser, sample.url, {
			viewport: { width: 1000, height: 1100 },
			deviceScaleFactor: 2,
		});
		const { clip, cards } = await around(tab);
		const shot = (await tab.screenshot({ clip })).toString("base64");
		await tab.close();
		const out = await browser.newPage({
			viewport: { width: 1040, height: 200 },
			deviceScaleFactor: 1.7,
		});
		await out.setContent(
			page(tool, filesColumn(tool, sample.dir, sample.total), shot),
		);
		await out.screenshot({ path: join(OUT, `${tool.id}.png`), fullPage: true });
		await out.close();
		process.stdout.write(`${tool.id}: ${sample.total} files, ${cards} cards\n`);
	} finally {
		await sample.stop();
	}
}

mkdirSync(OUT, { recursive: true });
const browser = await launch();
try {
	for (const [i, tool] of TOOLS.entries())
		await picture(browser, tool, PORT + i);
} finally {
	await browser.close();
}
