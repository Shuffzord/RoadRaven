// scripts/install-trial.ts
// Usage: bun scripts/install-trial.ts <release files dir> <version>
//
// On a fresh Windows, Linux or macOS machine (release-rehearsal.yml): serves
// the built release files locally, installs them with the one-line command from
// the README, and checks that the app that starts is <version>, opens a roadmap,
// writes a status change from the Event API to the file, picks up changes that
// something else makes to the file, and can pack a share link.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { getUserDataDir } from "../packages/desktop/src/bun/settings.ts";
import { unpackedSize } from "../packages/desktop/src/mainview/share/shareLink.ts";

const [dir = "", version = ""] = process.argv.slice(2);
const URL_BASE = "http://127.0.0.1:8765";
const EVENT_API = "127.0.0.1:47921";
const NODE = "c3d4e5f6-a7b8-4c9d-ae1f-2a3b4c5d6e7f"; // "Second Step" in samples/hello-world.json
const roadmap = join(homedir(), "trial.json");

const APP = "io.github.shuffzord.roadraven/stable/app";
const APP_ROOT = `${APP}/Resources/version.json`;
// What runs the app's main process.
const RUNTIMES: Record<string, string> = {
	win32: join(process.env.LOCALAPPDATA ?? "", APP, "bin/cottontail.exe"),
	linux: join(homedir(), ".local/share", APP, "bin/cottontail"),
	darwin: "/Applications/RoadRaven.app/Contents/MacOS/cottontail",
};
const VERSION_FILES: Record<string, string> = {
	win32: join(process.env.LOCALAPPDATA ?? "", APP_ROOT),
	linux: join(homedir(), ".local/share", APP_ROOT),
	darwin: "/Applications/RoadRaven.app/Contents/Resources/version.json",
};

async function until(what: string, seconds: number, probe: () => boolean | Promise<boolean>): Promise<void> {
	const attempt = () => Promise.resolve().then(probe).catch(() => false);
	const started = Date.now();
	while (!(await attempt())) {
		if (Date.now() - started > seconds * 1000) throw new Error(`timed out after ${seconds} s waiting for ${what}`);
		await Bun.sleep(500);
	}
	console.log(`ok  ${what} (${Math.round((Date.now() - started) / 1000)} s)`);
}

/**
 * The app's own packing of share links on the runtime that was installed. The
 * build leaves out parts of the runtime that it thinks the app does not use,
 * and brotli is in such a part: every other test runs on Bun or Node.
 */
async function packsShareLinks(): Promise<boolean> {
	const folder = mkdtempSync(join(tmpdir(), "roadraven-pack-"));
	const handler = resolve("packages/desktop/src/bun/rpc/shareRpc.ts");
	const text = "A share link. ".repeat(50);
	writeFileSync(
		join(folder, "pack.ts"),
		`import { createShareRpcHandlers } from ${JSON.stringify(handler)};
const { packed } = await createShareRpcHandlers().packText({ text: ${JSON.stringify(text)} });
console.log(packed);`,
	);
	await Bun.build({ entrypoints: [join(folder, "pack.ts")], outdir: folder, target: "bun" });
	const run = Bun.spawnSync([RUNTIMES[process.platform], join(folder, "pack.js")]);
	const packed = Buffer.from(run.stdout.toString().trim(), "base64");
	if (packed.length === 0) throw new Error(`no link was packed: ${run.stderr}`);
	return unpackedSize(packed) === text.length && brotliDecompressSync(packed).toString() === text;
}

mkdirSync(getUserDataDir(), { recursive: true });
writeFileSync(roadmap, readFileSync("samples/hello-world.json"));
writeFileSync(join(getUserDataDir(), "settings.json"), JSON.stringify({ setup: { completed: true }, recentFiles: [roadmap] }));

const server = Bun.serve({
	port: 8765,
	hostname: "127.0.0.1",
	fetch: async (req) => {
		const name = new URL(req.url).pathname;
		const file = Bun.file(join(name.startsWith("/install.") ? "." : resolve(dir), name));
		return (await file.exists()) ? new Response(file) : new Response("not found", { status: 404 });
	},
});

const command = process.platform === "win32"
	? ["powershell", "-NoProfile", "-Command", `irm ${URL_BASE}/install.ps1 | iex`]
	: ["sh", "-c", `curl -fsSL ${URL_BASE}/install.sh | sh`];
console.log(`$ ${command.at(-1)}`);
const installer = Bun.spawn(command, {
	// On Windows, Setup.exe waits for a click on Close before it starts the app;
	// this Electrobun switch clicks it.
	env: { ...process.env, ROADRAVEN_BASE_URL: URL_BASE, ELECTROBUN_INSTALLER_UI_AUTOCLOSE: "1" },
	stdout: "inherit",
	stderr: "inherit",
});

await until("the installed app answers", 240, async () => (await fetch(`http://${EVENT_API}/`)).ok);
await until(`the installed version is ${version}`, 10, () => JSON.parse(readFileSync(VERSION_FILES[process.platform], "utf8")).version === version);

if (!(await packsShareLinks())) throw new Error("the viewer would not open a link that this app packs");
console.log("ok  the installed app packs share links");

const ws = new WebSocket(`ws://${EVENT_API}`);
await until("a connection to the Event API", 10, () => ws.readyState === WebSocket.OPEN);
ws.send(JSON.stringify({ type: "hello", source: "install-trial", version }));
await until("a status change reaches the file", 60, () => {
	ws.send(JSON.stringify({ nodeId: NODE, status: "in-progress" }));
	return JSON.parse(readFileSync(roadmap, "utf8")).nodes[0].children[1].status === "in-progress";
});

let shown = "";
ws.onmessage = (m) => (shown = String(m.data));
const appShows = (title: string) => () => {
	ws.send(JSON.stringify({ type: "request", id: "1", method: "getRoadmap", params: {} }));
	return shown.includes(title);
};
const rename = (from: string, to: string) => readFileSync(roadmap, "utf8").replace(from, to);
writeFileSync(roadmap, rename("First Step", "Written outside"));
await until("the app shows a change written to the file from outside", 30, appShows("Written outside"));
// Most editors save by replacing the file.
writeFileSync(`${roadmap}.tmp`, rename("Written outside", "Replaced outside"));
renameSync(`${roadmap}.tmp`, roadmap);
await until("the app shows a change after the file was replaced", 30, appShows("Replaced outside"));
ws.close();
await until("the installer command ends", 60, () => installer.exitCode !== null);
if (installer.exitCode !== 0) throw new Error(`the installer command exited ${installer.exitCode}`);
await server.stop(true);
process.exit(0);
