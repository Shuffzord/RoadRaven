/**
 * A rendering of the RoadRaven pane inside Claude Code, made from the mod's
 * own draw code: copy plugins/roadraven-hud, add a test that draws the pane on
 * a staged roadmap (pane/dumpTest.ts), run `claude plugin test` on the copy,
 * draw the returned tree as a terminal page (pane/terminal.ts) and screenshot
 * it in Playwright's Chromium. Never touches a running Claude Code or app.
 *
 *   bun run packages/desktop/scripts/screenshots/pane.ts             # artifacts/showcase/pane/
 *   bun run packages/desktop/scripts/screenshots/pane.ts --publish   # also screenshots/hud-pane-render.png
 */
import { copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DUMP_MARKER, dumpTestSource, PANE_COLUMNS } from "./pane/dumpTest";
import { type ChatLine, parsePaneDump, terminalPage } from "./pane/terminal";

const REPO = resolve(import.meta.dir, "../../../..");
const OUT = resolve(REPO, "artifacts/showcase/pane");
const MOD = resolve(OUT, "mod");
const PNG = resolve(OUT, "hud-pane.png");
const PUBLISHED = resolve(REPO, "screenshots/hud-pane-render.png");

/** The chat the pane sits beside: an orchestrator that ran two agents and hands UAT to the person. */
const CHAT: readonly ChatLine[] = [
	{
		glyph: ">",
		text: "Run the next two Storefront 3.1 tasks with sub-agents",
		color: "#9a948a",
	},
	{ glyph: " ", text: "" },
	{ glyph: "●", text: "Two tasks are ready: Express checkout button and" },
	{ glyph: " ", text: " Order history export. Starting an agent on each." },
	{ glyph: " ", text: "" },
	{ glyph: "●", text: "Agent(checkout-worker)", color: "#ffa83d" },
	{
		glyph: " ",
		text: " ⎿ Done (14 tool uses · 41.2k tokens · 7m 0s)",
		color: "#9a948a",
	},
	{ glyph: "●", text: "Agent(export-worker)", color: "#ffa83d" },
	{
		glyph: " ",
		text: " ⎿ Done (9 tool uses · 18.7k tokens · 3m 0s)",
		color: "#9a948a",
	},
	{ glyph: " ", text: "" },
	{ glyph: "●", text: "Both agents are done. Two UAT checks are ready" },
	{ glyph: " ", text: " for you in the RoadRaven pane; the export check" },
	{ glyph: " ", text: " failed yesterday and waits for a fix." },
];

/** The mod as shipped, minus its own tests, plus the dump test. */
async function stageMod(): Promise<void> {
	const hud = resolve(REPO, "plugins/roadraven-hud");
	await rm(MOD, { recursive: true, force: true });
	await cp(hud, MOD, {
		recursive: true,
		filter: (path) => !path.endsWith(".test.ts") && !path.endsWith("README.md"),
	});
	await writeFile(resolve(MOD, "hooks/pane-dump.test.ts"), dumpTestSource());
}

async function runDump(): Promise<string> {
	const child = Bun.spawn(["claude", "plugin", "test", MOD], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	await child.exited;
	return `${out}\n${err}`;
}

/** Playwright's own CLI (it runs on Node: launching Chromium from Bun hangs on Windows). */
async function screenshot(htmlPath: string): Promise<void> {
	const child = Bun.spawn(
		[
			"bunx",
			"playwright",
			"screenshot",
			"--viewport-size=2720,1300",
			"--full-page",
			`file:///${htmlPath.replace(/\\/g, "/")}`,
			PNG,
		],
		{
			cwd: resolve(import.meta.dir, "../.."),
			stdout: "inherit",
			stderr: "inherit",
		},
	);
	if ((await child.exited) !== 0)
		throw new Error("playwright screenshot failed");
}

await mkdir(OUT, { recursive: true });
await stageMod();
const output = await runDump();
await rm(MOD, { recursive: true, force: true });
if (!output.includes(DUMP_MARKER)) throw new Error(output.slice(0, 2000));
const dump = parsePaneDump(output);
await writeFile(
	resolve(OUT, "pane.json"),
	`${JSON.stringify(dump, null, 2)}\n`,
);
const htmlPath = resolve(OUT, "pane.html");
// zoom 2: the CLI has no device scale factor that survives Windows argument splitting.
const page = terminalPage(dump, CHAT, PANE_COLUMNS).replace(
	"<style>",
	"<style>html{zoom:2}",
);
await writeFile(htmlPath, page);
await screenshot(htmlPath);
process.stdout.write(`Pane rendering: ${PNG}\n`);
if (Bun.argv.includes("--publish")) {
	await copyFile(PNG, PUBLISHED);
	process.stdout.write(`Published: ${PNG} -> ${PUBLISHED}\n`);
}
