// Records screenshots/plan-readers/live.gif: a sample plan file on the left, and
// on the right the browser tab of the built `serve` following the real file.
// Each frame is the tab and then the file as it was just after, so the
// picture cannot show a card changing before its file did. Needs ffmpeg.
// Run with `bun run screenshots:plans:gif`.
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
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

const OUT = join(ROOT, "screenshots/plan-readers/live.gif");
const PORT = 48_750;

// The part of the tab shown for the tree. A scene's `scale` is how much it is
// enlarged, so that cards are about the same size in every scene.
const TREE = { width: 690, height: 450 };
const WIDTH = 1100;
const HEIGHT = 500;

const BEFORE_MS = 1800;
const AFTER_MS = 2600;

const SCENES = [
	{
		id: "gsd",
		name: "GSD",
		scale: 1.5,
		file: ".planning/ROADMAP.md",
		edit: ["- [ ] 02-02-PLAN.md", "- [x] 02-02-PLAN.md"],
		windows: [
			[null, 0, 5],
			["### Phase 2", 0, 4],
		],
		cards: ["Checkout", "Basket", "Card payments"],
	},
	{
		id: "bmad",
		name: "BMAD",
		scale: 1.5,
		file: "_bmad-output/implementation-artifacts/2-2-card-payments.md",
		edit: ["- [ ] Handle a declined card", "- [x] Handle a declined card"],
		windows: [[null, 0, 14]],
		cards: [
			"Card payments",
			"Connect the card provider",
			"Handle a declined card",
			"Email the receipt",
		],
	},
	{
		id: "checklist",
		name: "Markdown checklist",
		scale: 1.8,
		file: "TODO.md",
		edit: ["- [ ] Email the receipt", "- [x] Email the receipt"],
		windows: [["## Checkout", 0, 7]],
		cards: [
			"Checkout",
			"Add a bike",
			"Take card payments",
			"Email the receipt",
		],
	},
];

function pane(scene, text, shot) {
	const changed = scene.edit[1];
	const lines = excerpt(text, scene.windows)
		.map((line) =>
			line.includes(changed) ? `<mark>${asHtml(line)}</mark>` : asHtml(line),
		)
		.join("\n");
	return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;width:${WIDTH}px;height:${HEIGHT}px;background:#0c0b09;color:#eae6df;font-family:Inter,system-ui,sans-serif;display:flex}
.file{width:${WIDTH - TREE.width}px;box-sizing:border-box;padding:0 14px;overflow:hidden;border-right:1px solid #3a342c;background:#17140f}
header{height:50px;line-height:50px;font-size:20px;font-weight:600;color:#f0a742;white-space:nowrap}
.path{font:13px ui-monospace,monospace;color:#9d968a;word-break:break-all;margin:0 0 10px}
pre{font:15px/1.6 ui-monospace,monospace;margin:0;white-space:pre-wrap;tab-size:2}
mark{background:#4a3612;color:#ffe2ad}
img{display:block;width:${TREE.width}px;height:${TREE.height}px}
.tree header{padding-left:14px}
</style><div class="file"><header>${scene.name}</header><p class="path">${asHtml(scene.file)}</p><pre>${lines}</pre></div>
<div class="tree"><header>RoadRaven, following the file</header><img src="data:image/png;base64,${shot}"></div>`;
}

/** Make the scene's change in the real file. */
function apply(path, [from, to]) {
	const text = readFileSync(path, "utf-8");
	if (!text.includes(from)) throw new Error(`no "${from}" in ${path}`);
	writeFileSync(path, text.replace(from, to));
}

/** Photograph the tab over and over, making the change on the way. */
async function record(tab, scene, path, clip) {
	const moments = [];
	let edited = 0;
	setTimeout(() => {
		apply(path, scene.edit);
		edited = Date.now();
	}, BEFORE_MS);
	while (!edited || Date.now() - edited < AFTER_MS) {
		const at = Date.now();
		// The file is read after the photograph, so it is never the older one.
		const shot = (await tab.screenshot({ clip })).toString("base64");
		const text = readFileSync(path, "utf-8");
		moments.push({ at, html: pane(scene, text, shot) });
		await new Promise((r) => setTimeout(r, 60));
	}
	const end = Date.now();
	return moments.map((m, i) => ({
		html: m.html,
		ms: (moments[i + 1]?.at ?? end) - m.at,
	}));
}

/** The moments of one scene: what the file said and what the tab showed, when. */
async function film(browser, scene, port) {
	const sample = await serveSample(scene.id, port);
	try {
		const tab = await openTree(browser, sample.url, {
			viewport: { width: 1500, height: 1000 },
			deviceScaleFactor: scene.scale,
		});
		const { clip } = await around(tab, scene.cards);
		const width = TREE.width / scene.scale;
		const height = TREE.height / scene.scale;
		const fixed = {
			x: Math.round(clip.x + (clip.width - width) / 2),
			y: Math.round(clip.y + (clip.height - height) / 2),
			width,
			height,
		};
		const path = join(sample.dir, scene.file);
		const moments = await record(tab, scene, path, fixed);
		await tab.close();
		return moments;
	} finally {
		await sample.stop();
	}
}

const frames = mkdtempSync(join(tmpdir(), "plan-gif-"));
const browser = await launch();
try {
	const moments = [];
	for (const [i, scene] of SCENES.entries())
		moments.push(...(await film(browser, scene, PORT + i)));
	const page = await browser.newPage({
		viewport: { width: WIDTH, height: HEIGHT },
	});
	// Frames that look the same become one, shown for as long as all of them.
	const list = [];
	let last = "";
	for (const { html, ms } of moments) {
		if (html === last) {
			list.at(-1).ms += ms;
			continue;
		}
		last = html;
		await page.setContent(html);
		const file = join(frames, `${list.length}.png`);
		await page.screenshot({ path: file });
		list.push({ file, ms });
	}
	const concat = list
		.map((f) => `file '${f.file}'\nduration ${(f.ms / 1000).toFixed(3)}\n`)
		.join("");
	// ffmpeg ignores the last duration unless the frame is named once more.
	writeFileSync(
		join(frames, "list.txt"),
		`${concat}file '${list.at(-1).file}'\n`,
	);
	mkdirSync(join(OUT, ".."), { recursive: true });
	execFileSync("ffmpeg", [
		"-y",
		"-loglevel",
		"error",
		"-f",
		"concat",
		"-safe",
		"0",
		"-i",
		join(frames, "list.txt"),
		"-vf",
		"fps=10,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
		"-loop",
		"0",
		OUT,
	]);
	process.stdout.write(`${OUT}: ${list.length} different frames\n`);
} finally {
	await browser.close();
	rmSync(frames, { recursive: true, force: true });
}
