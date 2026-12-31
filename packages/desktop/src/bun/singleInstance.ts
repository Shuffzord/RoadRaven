import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { getUserDataDir } from "./settings";

/**
 * One running app per channel on Linux and macOS. The bundled Chromium allows
 * one process per profile folder, so a second app gets no window and crashes.
 * (Chromium starts beside this code, so it cannot be stopped from here;
 * `chromiumFlags` in electrobun.config.ts keeps it from opening a browser.)
 *
 * The first app listens on a socket in the user-data folder. A later start
 * that can connect asks it, by connecting, to show its window. A socket file
 * left by a crash accepts nobody and is replaced.
 *
 * Not on Windows, which uses the system's WebView2 and has no such conflict.
 *
 * @returns false when another app is running; the caller must exit.
 */
export async function claimSingleInstance(
	channel: string,
	onSecondStart: () => void,
	dir = getUserDataDir(),
): Promise<boolean> {
	if (process.platform === "win32") return true;
	const path = join(dir, `app-${channel}.sock`);
	if (await canConnect(path)) return false;
	try {
		mkdirSync(dir, { recursive: true });
		rmSync(path, { force: true });
		await listen(path, onSecondStart);
	} catch (e) {
		// A path too long for a socket, a read-only folder: run without it.
		console.warn(`[singleInstance] not listening on ${path}:`, e);
	}
	return true;
}

/**
 * macOS refuses an app that puts itself in front; `open` may do it for the user
 * who has just started the app. After a moment, so that it finds this process
 * and not the second one, which is ending.
 */
export function showMacApp(): void {
	const bundle = join(dirname(process.execPath), "..", "..");
	setTimeout(() => spawn("open", [bundle], { stdio: "ignore" }), 1000);
}

function canConnect(path: string): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect(path);
		socket.once("connect", () => {
			socket.end();
			resolve(true);
		});
		socket.once("error", () => resolve(false));
	});
}

function listen(path: string, onSecondStart: () => void): Promise<void> {
	return new Promise((resolve, reject) => {
		const server = createServer((socket) => {
			socket.on("error", () => undefined);
			socket.end();
			onSecondStart();
		});
		server.once("error", reject);
		server.listen(path, resolve);
		server.unref();
	});
}
