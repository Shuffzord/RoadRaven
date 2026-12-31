// scripts/macos/exercise.ts
// Usage: bun scripts/macos/exercise.ts <artifacts dir> <output dir>
// The artifacts dir holds release/ (the build under test) and next/ (the same
// app at a higher version, for the update check).
//
// Runs on a GitHub Mac runner (.github/workflows/macos.yml), because nobody on
// the project has a Mac. It installs the built app the way a user does
// (curl install.sh | sh), then uses it with real key presses. Every check reads
// something the app did - a file, its log, an Event API answer - and leaves a
// screenshot in the output dir. All checks run; any failure exits 1.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [artifacts = "", out = ""] = process.argv.slice(2);
const HOME = homedir();
const APP = "/Applications/RoadRaven.app";
const LOG = join(HOME, "Library/Logs/RoadRaven/roadraven.log");
const USER_DATA = join(HOME, "Library/Application Support/RoadRaven");
const VERSION_JSON = `${APP}/Contents/Resources/version.json`;
const RELEASE_URL = "http://127.0.0.1:8765";
const EVENT_API = "127.0.0.1:47921";
const ROADMAP = join(HOME, "hello.json");
const SECOND_STEP = "c3d4e5f6-a7b8-4c9d-ae1f-2a3b4c5d6e7f";
const KEY = { return: 36, escape: 53, tab: 48, a: 0, c: 8, d: 2, f: 3, g: 5, n: 45, o: 31, q: 12, s: 1, v: 9 };

const sleep = (ms: number) => Bun.sleep(ms);

function sh(cmd: string[], env: Record<string, string> = {}): string {
	const p = Bun.spawnSync(cmd, { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe", timeout: 120_000 });
	const text = p.stdout.toString() + p.stderr.toString();
	if (p.exitCode !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")} exited ${p.exitCode}: ${text.trim().slice(-600)}`);
	return text.trim();
}

const systemEvents = (action: string) => sh(["osascript", "-e", `tell application "System Events" to ${action}`]);
const press = async (key: keyof typeof KEY, ...mods: ("command" | "shift")[]) => {
	systemEvents(`key code ${KEY[key]} using {${mods.map((m) => `${m} down`).join(", ")}}`);
	await sleep(700);
};
const type = async (text: string) => {
	systemEvents(`keystroke "${text}"`);
	await sleep(500);
};
const frontmost = () => {
	try {
		return systemEvents("get name of first process whose frontmost is true");
	} catch {
		return "nothing";
	}
};

async function until<T>(what: string, seconds: number, probe: () => T | Promise<T>): Promise<NonNullable<T>> {
	const attempt = () => Promise.resolve().then(probe).catch(() => null);
	const deadline = Date.now() + seconds * 1000;
	let value = await attempt();
	while (!value && Date.now() < deadline) {
		await sleep(400);
		value = await attempt();
	}
	if (value) return value as NonNullable<T>;
	throw new Error(`timed out after ${seconds} s waiting for ${what}`);
}

const appUp = () => fetch(`http://${EVENT_API}/`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
const appDown = async () => !(await appUp());
const log = () => (existsSync(LOG) ? readFileSync(LOG, "utf8") : "");

/** One Event API connection: hello, then an event or nothing, then one request. */
async function eventApi(method = "getRoadmap", params: object = {}, event?: object, version = appVersion): Promise<string> {
	const ws = new WebSocket(`ws://${EVENT_API}`);
	let answer = "";
	ws.onmessage = (m) => {
		if (String(m.data).includes('"type":"response"')) answer = String(m.data);
	};
	await until("the Event API connection", 5, () => ws.readyState === WebSocket.OPEN);
	const send = (frame: object) => ws.send(JSON.stringify(frame));
	send({ type: "hello", source: "claude-code", version, install: "npm" });
	if (event) send(event);
	await sleep(1000);
	send({ type: "request", id: "1", method, params });
	await until("the Event API answer", 8, () => answer);
	ws.close();
	return answer;
}

const appVersion: string = JSON.parse(readFileSync("packages/desktop/package.json", "utf8")).version;

/** No wizard, no update question: they would cover the window. */
const QUIET = { setup: { completed: true }, updates: { autoCheck: false } };

const results: { name: string; ok: boolean; detail: string }[] = [];
let shots = 0;
function shot(name: string): void {
	const file = join(out, `${String(++shots).padStart(2, "0")}-${name}.png`);
	Bun.spawnSync(["screencapture", "-x", file]);
}

async function check(name: string, run: () => Promise<string>): Promise<void> {
	let ok = true;
	let detail: string;
	try {
		detail = await run();
	} catch (e) {
		ok = false;
		detail = (e as Error).message;
	}
	shot(name.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
	results.push({ name, ok, detail });
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail} [${Math.round(performance.now() / 1000)} s, in front: ${frontmost()}]`);
}

async function start(settings?: object): Promise<void> {
	if (settings) {
		mkdirSync(USER_DATA, { recursive: true });
		writeFileSync(join(USER_DATA, "settings.json"), JSON.stringify(settings));
	}
	sh(["open", APP]);
	await until("the app to start", 60, appUp);
	await sleep(4000);
}

mkdirSync(out, { recursive: true });
writeFileSync(ROADMAP, readFileSync("samples/hello-world.json"));

// The release: what the CI build produced, plus SHA256SUMS and install.sh.
sh(["sh", "-c", 'cp install.sh "$0" && cd "$0" && shasum -a 256 *.dmg *.zst *.json > SHA256SUMS', join(artifacts, "release")]);
let served = "release";
const server = Bun.serve({
	port: 8765,
	hostname: "127.0.0.1",
	fetch: async (req) => {
		const file = Bun.file(join(artifacts, served, new URL(req.url).pathname));
		return (await file.exists()) ? new Response(file) : new Response("not found", { status: 404 });
	},
});

async function install(): Promise<string> {
	const p = Bun.spawn(["sh", "-c", `curl -fsSL ${RELEASE_URL}/install.sh | sh`], {
		env: { ...process.env, ROADRAVEN_BASE_URL: RELEASE_URL },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [text, errors] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
	if ((await p.exited) !== 0) throw new Error(errors.slice(-600));
	return text;
}

await check("Install with one command", async () => {
	await install();
	await until("the app to start", 120, appUp);
	await sleep(4000);
	return `installed ${APP}; it started by itself`;
});

await check("First start shows the setup wizard", async () => {
	if (/setup/.test(existsSync(join(USER_DATA, "settings.json")) ? readFileSync(join(USER_DATA, "settings.json"), "utf8") : "")) throw new Error("not a first start");
	return `frontmost app: ${frontmost()}`;
});

await check("Quit with Cmd+Q", async () => {
	if (!(await appUp())) throw new Error("the app is not running");
	await press("q", "command");
	await until("the app to quit", 15, appDown);
	return "the app quit";
});

/** Ends whatever a failed check left running, so that the next one starts clean. */
async function stop(): Promise<void> {
	const signal = (name: string) => Bun.spawnSync(["pkill", name, "-f", `${APP}/Contents/|osascript -l JavaScript`]);
	const gone = () => Bun.spawnSync(["pgrep", "-f", `${APP}/Contents/MacOS/`]).exitCode !== 0;
	signal("-TERM");
	await until("the app to be gone", 10, gone).catch(() => signal("-KILL"));
	await sleep(2000);
}

await stop();

// A short clip of the app in use. screencapture ignores signals, so it gets a length.
const recording = Bun.spawn(["screencapture", "-v", "-V", "75", "-x", join(out, "recording.mov")], { stdin: "ignore" });

await check("Second start", async () => {
	await start(QUIET);
	// WebKit misplaces the cards, and no other check sees that (electrobun.config.ts).
	const helpers = sh(["ps", "-Axo", "command"]).split("\n").filter((c) => c.startsWith(`${APP}/Contents/Frameworks/`));
	if (!helpers.some((c) => c.includes("--type=renderer"))) throw new Error(`no Chromium renderer among: ${helpers.map((c) => c.slice(0, 160)).join(" | ")}`);
	return "started with an empty window, drawn by the bundled Chromium";
});

await check("Open a file (Cmd+O, native dialog)", async () => {
	await press("o", "command");
	await sleep(1500);
	shot("open-dialog");
	await press("g", "command", "shift");
	await type(ROADMAP);
	await press("return");
	await sleep(1000);
	await press("return");
	await until("Hello World in the app", 15, async () => (await eventApi()).includes("Hello World"));
	return `the app shows ${ROADMAP}`;
});

// Later checks need the roadmap even when the dialog check failed.
if (!(await eventApi()).includes("Hello World")) {
	await stop();
	await start({ ...QUIET, recentFiles: [ROADMAP] });
}

await check("Status change through the Event API", async () => {
	const answer = await eventApi("getNode", { nodeId: SECOND_STEP }, { nodeId: SECOND_STEP, status: "in-progress" });
	if (!answer.includes('"status":"in-progress"')) throw new Error(`app says ${answer}`);
	await until("the change in the file", 10, () => JSON.parse(readFileSync(ROADMAP, "utf8")).nodes[0].children[1].status === "in-progress");
	return "not-started to in-progress, in the app and in the file";
});

await check("A change made outside the app shows up", async () => {
	const rename = (from: string, to: string) => readFileSync(ROADMAP, "utf8").replace(from, to);
	writeFileSync(ROADMAP, rename("Blocked Step", "Written outside"));
	await until("the written change in the app", 15, async () => (await eventApi()).includes("Written outside"));
	// Most editors save by replacing the file.
	writeFileSync(`${ROADMAP}.tmp`, rename("Written outside", "Replaced outside"));
	renameSync(`${ROADMAP}.tmp`, ROADMAP);
	await until("the replaced file in the app", 15, async () => (await eventApi()).includes("Replaced outside"));
	return "after a plain write and after the file was replaced";
});

await check("Copy and paste in a text field", async () => {
	Bun.spawnSync(["pbcopy"], { stdin: new TextEncoder().encode("before") });
	await press("f", "command");
	await type("Second");
	await press("a", "command");
	await press("c", "command");
	const copied = sh(["pbpaste"]);
	if (copied !== "Second") throw new Error(`the clipboard holds "${copied}", not "Second"`);
	return "Cmd+A and Cmd+C copied the search text";
});
await press("escape");

/** Clicks a card: the outline and the canvas are web content, so by position in the window. */
const clickInWindow = (x: number, y: number) =>
	systemEvents(`tell (first process whose frontmost is true) to click at {(item 1 of (get position of window 1)) + ${x}, (item 2 of (get position of window 1)) + ${y}}`);

const cards = async () => (await eventApi()).split('"title":').length;
const makesOneCard = async (...keys: (keyof typeof KEY)[]) => {
	const before = await cards();
	clickInWindow(385, 235);
	await sleep(700);
	for (const key of keys) await press(key, "command");
	await sleep(1000);
	const more = (await cards()) - before;
	await press("escape"); // a new card opens its rename field
	if (more !== 1) throw new Error(`${more} new cards`);
	return "one new card";
};
await check("Duplicate a card with Cmd+D", () => makesOneCard("d"));
await check("Copy and paste a card with Cmd+C and Cmd+V", () => makesOneCard("c", "v"));

const saveDialog = () => Bun.spawnSync(["pgrep", "-f", "osascript -l JavaScript"]).exitCode === 0;
const saveAs = async (name: string, confirm: "return" | "escape") => {
	await press("s", "command", "shift");
	await until("the native save dialog", 8, saveDialog);
	await sleep(2500);
	shot(`save-dialog-${confirm}`);
	if (confirm === "return") {
		// Pasted, not typed: Cmd+A and Cmd+V have to work in the dialog as well.
		Bun.spawnSync(["pbcopy"], { stdin: new TextEncoder().encode(name) });
		await press("a", "command");
		await press("v", "command");
	}
	await press(confirm);
	await until("the dialog to close", 8, () => !saveDialog());
	await sleep(1000);
};

await check("Cancel the save dialog", async () => {
	await saveAs("", "escape");
	if (!(await eventApi()).includes("Hello World")) throw new Error("the roadmap is gone");
	return "the roadmap stays open";
});

await check("Save As (native dialog)", async () => {
	await saveAs("copy.json", "return");
	const saved = await until("the saved file", 10, () => (existsSync(join(HOME, "copy.json")) ? readFileSync(join(HOME, "copy.json"), "utf8") : null));
	if (!saved.includes("Hello World")) throw new Error("the saved file has no roadmap");
	return "~/copy.json holds the roadmap";
});

await check("Update hint for a newer agent", async () => {
	await eventApi("getRoadmap", {}, undefined, "99.0.0");
	await sleep(500);
	await until("the version mismatch in the log", 5, () => /mismatch/i.test(log()));
	return "the app saw a newer agent; the screenshot shows the text";
});

const closeButton = () =>
	systemEvents("tell (first process whose frontmost is true) to click button 1 of window 1");

/** An untitled roadmap with edits asks for a file again every 30 seconds. */
const cancelSaveDialog = async () => {
	if (!saveDialog()) return;
	// More than once: a slow machine shows the dialog some time after its process.
	await until("the save dialog to close", 20, async () => {
		await sleep(1500);
		if (saveDialog()) await press("escape");
		return !saveDialog();
	});
};

/** What the Dock's Quit and a logout send. */
const quitEvent = () => Bun.spawnSync(["osascript", "-e", 'tell application id "io.github.shuffzord.roadraven" to quit'], { timeout: 5000 });

const asksBeforeLosingWork = async (leave: () => unknown) => {
	await press("n", "command");
	await until("a new roadmap", 8, async () => !(await eventApi()).includes("Hello World"));
	const rootId = JSON.parse(await eventApi()).result.schema.nodes[0].id;
	await eventApi("createNode", { parentId: rootId, title: "Unsaved node" });
	// The first edit of an untitled roadmap asks where to save it. Not now.
	await until("the save dialog of the first edit", 8, saveDialog);
	await cancelSaveDialog();
	leave();
	await sleep(10_000);
	shot("close-guard-question");
	if (!(await appUp())) throw new Error("the app closed while its question was open");
	await press("escape");
	await sleep(4000);
	if (!(await eventApi()).includes("Unsaved node")) throw new Error("the work is gone after Cancel");
	await cancelSaveDialog();
	leave();
	await sleep(2000);
	// From "Save As...", which has the focus, back over "Cancel" to "Don't save".
	await press("tab", "shift");
	await press("tab", "shift");
	await press("return");
	await until("the app to quit after Don't save", 15, appDown);
	return "it asked and waited 10 seconds, Cancel kept the work, Don't save quit";
};

await check("Close button asks about unsaved work", () => asksBeforeLosingWork(closeButton));
await stop();
await check("Quit from the Dock asks about unsaved work", async () => {
	await start({ ...QUIET, recentFiles: [ROADMAP] });
	return asksBeforeLosingWork(quitEvent);
});
await stop();

await check("Quit from the Dock saves the last edit", async () => {
	await start({ ...QUIET, recentFiles: [ROADMAP] });
	const rootId = JSON.parse(await eventApi()).result.schema.nodes[0].id;
	await eventApi("createNode", { parentId: rootId, title: "Last edit" });
	quitEvent();
	await until("the app to quit", 15, appDown);
	if (!readFileSync(ROADMAP, "utf8").includes("Last edit")) throw new Error("the last edit is not in the file");
	return "a card added just before is in the file";
});

await check("Starting a second copy shows the first", async () => {
	await start({ ...QUIET, recentFiles: [ROADMAP] });
	sh(["open", "-a", "TextEdit"]);
	await sleep(2000);
	Bun.spawnSync(["open", "-n", APP], { timeout: 20_000 });
	await sleep(9000);
	const copies = sh(["ps", "-Axo", "command"]).split("\n").filter((c) => c.startsWith(`${APP}/Contents/MacOS/cottontail`)).length;
	const windows = systemEvents('get name of windows of (every process whose name is "cottontail")');
	if (copies !== 1 || !/^hello\.json — RoadRaven$/.test(windows)) throw new Error(`${copies} copies run, windows: ${windows}`);
	if (frontmost() !== "cottontail") throw new Error(`${frontmost()} is in front`);
	return "one copy runs, with one window, in front";
});
await stop();

writeFileSync(join(out, "roadraven.log"), log());
await stop();

await check("Close button quits a saved window", async () => {
	await start({ ...QUIET, recentFiles: [ROADMAP] });
	closeButton();
	await until("the app to quit", 15, appDown);
	return "the app quit";
});
await stop();

await check("The app updates itself", async () => {
	served = "next";
	const next = JSON.parse(readFileSync(join(artifacts, "next", `stable-macos-${process.arch}-update.json`), "utf8")).version;
	await start({ setup: { completed: true }, recentFiles: [ROADMAP] });
	await until("the update offer", 30, () => log().includes("-> 'available'"));
	await sleep(1000);
	shot("update-offer");
	await press("return");
	await until("the download", 180, () => log().includes("-> 'ready'"));
	await sleep(1000);
	shot("update-ready");
	await press("return");
	await until("the new version on disk", 90, () => JSON.parse(readFileSync(VERSION_JSON, "utf8")).version === next);
	await until("the new version to start", 90, appUp);
	await sleep(4000);
	sh(["codesign", "--verify", "--deep", "--strict", APP]);
	return `${appVersion} became ${next} and restarted; its signature is valid`;
});

await check("The installer refuses while the app runs", async () => {
	served = "release";
	const refusal = await install().then(() => "", (e: Error) => e.message);
	if (!refusal.includes("Quit it")) throw new Error(`it said: ${refusal || "nothing, it went on"}`);
	return refusal.trim();
});
await stop();

await check("Install over an existing copy", async () => {
	await install();
	await until("the app to start", 120, appUp);
	await sleep(3000);
	const { version } = JSON.parse(readFileSync(VERSION_JSON, "utf8"));
	if (version !== appVersion) throw new Error(`${VERSION_JSON} says ${version}`);
	return `version ${version} is back`;
});
await stop();

// What a browser does: it marks the .dmg, and everything copied out of it.
sh(["xattr", "-w", "-r", "com.apple.quarantine", `0081;${Math.floor(Date.now() / 1000).toString(16)};Safari;`, APP]);
await check("macOS blocks a browser download", async () => {
	Bun.spawnSync(["open", APP], { timeout: 20_000 });
	await sleep(8000);
	if (await appUp()) throw new Error("it started: the kit's text about the warning is wrong");
	return "macOS shows its warning and does not start the app";
});
await until("the warning to close", 10, () => systemEvents('tell process "CoreServicesUIAgent" to click button "Done" of window 1')).catch((e) => console.log(e.message));
await sleep(2000);

await check("The way past the block works", async () => {
	sh(["xattr", "-dr", "com.apple.quarantine", APP]);
	await start(QUIET);
	return "after `xattr -dr com.apple.quarantine /Applications/RoadRaven.app` it starts";
});

await check("The report for the friend test kit", async () => {
	sh(["sh", "scripts/macos/collect-logs.sh"]);
	const report = readFileSync(join(HOME, "Desktop/RoadRaven-report.txt"), "utf8");
	writeFileSync(join(out, "RoadRaven-report.txt"), report);
	for (const part of ["ProductVersion", appVersion, "main process initialized", '"ok":true']) {
		if (!report.includes(part)) throw new Error(`the report has no ${part}`);
	}
	if (report.includes(HOME)) throw new Error("the report names the user's folder");
	return `${Math.round(report.length / 1024)} KB on the Desktop`;
});

await recording.exited;
server.stop(true);

const table = ["| Check | Result | Detail |", "|---|---|---|", ...results.map((r) => `| ${r.name} | ${r.ok ? "pass" : "**FAIL**"} | ${r.detail.replace(/[\n|]+/g, " ")} |`)].join("\n");
writeFileSync(join(out, "results.md"), `${table}\n`);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`, { flag: "a" });
process.exit(results.some((r) => !r.ok) ? 1 : 0);
