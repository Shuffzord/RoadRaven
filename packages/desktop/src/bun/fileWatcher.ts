import type { FSWatcher } from "node:fs";
import { existsSync, statSync, watch } from "node:fs";
import { basename, dirname, resolve as pathResolve } from "node:path";
import { isPlanView } from "../planView";

const activeWatchers = new Map<string, FSWatcher>();
const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
// Paths whose folder is gone for now: looked at until the file is back.
const missingFileTimers = new Map<string, ReturnType<typeof setInterval>>();
const MISSING_FILE_POLL_MS = 500;

// Self-write suppression. saveFile / saveFileAs / flushPending call
// markSelfWrite(path) right after atomicWrite returns; the watcher's debounced
// callback checks isRecentSelfWrite(path) and skips dispatching when the change
// was caused by our own write. Without this, every save triggers a watcher
// event 500ms later and — if the user has started a new edit in that window —
// the dirty/active branch in handleExternalFileChange shows the
// ExternalEditToast as if a third party edited the file.
const selfWrites = new Map<string, { at: number; stamp: string | null }>();
const SELF_WRITE_WINDOW_MS = 2000;

/** Which file is at the path, how long it is and when it was last written:
 *  what tells the file as we left it from one another program has written. */
function stampOf(filePath: string): string | null {
	try {
		const stat = statSync(filePath);
		return `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
	} catch {
		return null;
	}
}

/** Record that we just wrote to `filePath` so the next watcher fire is suppressed. */
export function markSelfWrite(filePath: string): void {
	const path = pathResolve(filePath);
	selfWrites.set(path, { at: Date.now(), stamp: stampOf(path) });
}

/** Still the file as we left it: another program's write right after ours is news. */
function isRecentSelfWrite(filePath: string): boolean {
	const path = pathResolve(filePath);
	const mark = selfWrites.get(path);
	if (mark === undefined) return false;
	// Ours only while the file is still as we left it: another program may
	// have written to it right after we did.
	if (Date.now() - mark.at < SELF_WRITE_WINDOW_MS)
		return stampOf(path) === mark.stamp;
	// Window elapsed — clean up the stale entry so the map doesn't grow unbounded.
	selfWrites.delete(path);
	return false;
}

/** Windows and macOS report the name as stored, whatever case it was opened in. */
export function sameName(
	a: string,
	b: string,
	platform: string = process.platform,
): boolean {
	return platform === "win32" || platform === "darwin"
		? a.toLowerCase() === b.toLowerCase()
		: a === b;
}

/**
 * Watch a file for changes with debounce.
 * If a watcher already exists for the given path, it is replaced.
 */
export function watchFile(
	filePath: string,
	onChanged: (path: string) => void,
	debounceMs = isPlanView(filePath) ? 100 : 500,
): void {
	// Close existing watcher for this path if any
	stopWatching(filePath);

	// The folder, not the file: a save by rename (ours and most editors') puts a
	// new file at the path, and a watcher on the old one would hear nothing more.
	// It hears the file removed and put back as well.
	const folder = dirname(filePath);
	const name = basename(filePath);
	const watched = statSync(folder).ino;
	const watcher = watch(folder, (eventType, changed) => {
		// A branch switch can take the folder too, and this watch with it.
		if (inodeOf(folder) !== watched) {
			waitForReturn(filePath, onChanged, debounceMs);
			return;
		}
		if (changed && !sameName(changed.toString(), name)) return;
		if (eventType !== "change" && eventType !== "rename") return;

		// Debounce: cancel pending timer, set new one
		const existing = debounceTimers.get(filePath);
		if (existing) clearTimeout(existing);
		debounceTimers.set(
			filePath,
			setTimeout(() => {
				debounceTimers.delete(filePath);
				// Self-write suppression: if we just wrote this path ourselves
				// (saveFile/saveFileAs/flushPending), don't fire pushFileChanged
				// — otherwise the user sees "File changed externally" toast on
				// their own save. The window covers the watcher's 500ms debounce
				// plus headroom for slow writes.
				if (isRecentSelfWrite(filePath)) return;
				onChanged(filePath);
			}, debounceMs),
		);
	});

	watcher.on("error", () => {
		waitForReturn(filePath, onChanged, debounceMs);
	});

	activeWatchers.set(filePath, watcher);
}

function inodeOf(path: string): number | null {
	try {
		return statSync(path).ino;
	} catch {
		return null;
	}
}

/** The folder is gone: say so, look for the file until it is back, watch again. */
function waitForReturn(
	filePath: string,
	onChanged: (path: string) => void,
	debounceMs: number,
): void {
	stopWatching(filePath);
	const timer = setInterval(() => {
		if (!existsSync(filePath)) return;
		watchFile(filePath, onChanged, debounceMs);
		onChanged(filePath);
	}, MISSING_FILE_POLL_MS);
	timer.unref?.();
	missingFileTimers.set(filePath, timer);
	if (!existsSync(filePath)) onChanged(filePath);
}

/**
 * Stop watching a specific file.
 */
export function stopWatching(filePath: string): void {
	const existing = activeWatchers.get(filePath);
	if (existing) {
		existing.close();
		activeWatchers.delete(filePath);
	}
	const timer = debounceTimers.get(filePath);
	if (timer) {
		clearTimeout(timer);
		debounceTimers.delete(filePath);
	}
	const waiting = missingFileTimers.get(filePath);
	if (waiting) {
		clearInterval(waiting);
		missingFileTimers.delete(filePath);
	}
}

/**
 * Stop all active file watchers.
 */
export function stopAllWatchers(): void {
	for (const path of [...activeWatchers.keys(), ...missingFileTimers.keys()]) {
		stopWatching(path);
	}
}

/**
 * Get the number of watched files that are there.
 */
export function getActiveWatcherCount(): number {
	return [...activeWatchers.keys()].filter((p) => existsSync(p)).length;
}
