// What the plan readers' still pictures and moving one have in common: the
// built `serve` on a copy of a sample, its browser tab, and the pane that shows
// a plan file exactly as it is on disk.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

export const ROOT = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../..",
);
const SAMPLES = join(ROOT, "samples/fixtures/plans");
const BIN = join(ROOT, "plugins/claude-code/dist/index.js");

/** CHROMIUM_PATH: a browser already installed, instead of Playwright's own. */
export const launch = () =>
	chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });

export const asHtml = (text) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function lineOf(lines, marker) {
	const at = marker === null ? 0 : lines.findIndex((l) => l.includes(marker));
	if (at < 0) throw new Error(`"${marker}" is not in the sample`);
	return at;
}

/**
 * Lines of a file as they are, with "…" wherever some are left out. `windows`
 * are [marker, linesBefore, lineCount]; a null marker starts at the top.
 */
export function excerpt(text, windows) {
	const lines = text.trimEnd().split("\n");
	const out = [];
	let shown = 0;
	for (const [marker, before, count] of windows) {
		const at = lineOf(lines, marker);
		const from = Math.max(shown, at - before);
		const to = Math.min(lines.length, at - before + count);
		if (from > shown) out.push("…");
		out.push(...lines.slice(from, to));
		shown = Math.max(shown, to);
	}
	if (shown < lines.length) out.push("…");
	return out;
}

async function until(found, what) {
	for (let i = 0; i < 150; i++) {
		const value = found();
		if (value) return value;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`no ${what}`);
}

/**
 * `serve --no-open` on a copy of one sample, with its own empty home folder, so
 * nothing of yours is read or written. The copy's folder is "bike-shop", which
 * names the tree.
 */
export async function serveSample(id, port) {
	const work = mkdtempSync(join(tmpdir(), "plan-shot-"));
	const dir = join(work, "bike-shop");
	cpSync(join(SAMPLES, id), dir, { recursive: true });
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
	const stop = async () => {
		server.kill("SIGINT");
		await new Promise((r) => server.once("exit", r));
		rmSync(work, { recursive: true, force: true });
	};
	try {
		const url = await until(
			() => /(http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+)/.exec(log)?.[1],
			`address from serve in ${id}: ${log}`,
		);
		const total = Number(/Following (\d+) plan files/.exec(log)?.[1]);
		return { dir, url, total, stop };
	} catch (err) {
		await stop();
		throw err;
	}
}

/** The tab showing the tree, left to right, sidebar away, fitted. */
export async function openTree(
	browser,
	url,
	options,
	root = "bike-shop plans",
) {
	const tab = await browser.newPage({ colorScheme: "dark", ...options });
	await tab.goto(url);
	// The tab draws only the cards in view, so wait for the tree, not for one.
	await tab.getByText(root).first().waitFor();
	await tab.getByRole("button", { name: "LR", exact: true }).click();
	await tab.getByRole("button", { name: "Collapse sidebar" }).click();
	await tab.waitForTimeout(600);
	await tab.getByRole("button", { name: "Fit", exact: true }).click();
	await tab.waitForTimeout(1200);
	return tab;
}

/** The rectangle around the cards with these titles (all cards without any). */
export async function around(tab, titles) {
	const boxes = await tab.locator("foreignObject").evaluateAll(
		(cards, wanted) =>
			cards
				.map((c) => c.firstElementChild)
				.filter((c) => !wanted || wanted.some((t) => c.innerText.startsWith(t)))
				.map((c) => c.getBoundingClientRect().toJSON()),
		titles ?? null,
	);
	const left = Math.min(...boxes.map((b) => b.left)) - 16;
	const top = Math.min(...boxes.map((b) => b.top)) - 16;
	return {
		clip: {
			x: left,
			y: top,
			width: Math.max(...boxes.map((b) => b.right)) + 16 - left,
			height: Math.max(...boxes.map((b) => b.bottom)) + 16 - top,
		},
		cards: boxes.length,
	};
}
