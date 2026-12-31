// scripts/install-trial.ts
// Usage: bun scripts/install-trial.ts <release files dir> <version>
//
// On a fresh Windows, Linux or macOS machine (release-rehearsal.yml): serves
// the built release files locally, installs them with the one-line command from
// the README, and checks that the app that starts is <version>, opens a roadmap,
// writes a status change from the Event API to the file and picks up changes
// that something else makes to the file.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { getUserDataDir } from "../packages/desktop/src/bun/settings.ts";

const [dir = "", version = ""] = process.argv.slice(2);
const URL_BASE = "http://127.0.0.1:8765";
const EVENT_API = "127.0.0.1:47921";
const NODE = "c3d4e5f6-a7b8-4c9d-ae1f-2a3b4c5d6e7f"; // "Second Step" in samples/hello-world.json
const roadmap = join(homedir(), "trial.json");

const APP_ROOT = "io.github.shuffzord.roadraven/stable/app/Resources/version.json";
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
