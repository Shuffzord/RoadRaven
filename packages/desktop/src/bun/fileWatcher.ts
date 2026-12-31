import type { FSWatcher } from "node:fs";
import { statSync, watch } from "node:fs";
import { basename, dirname, resolve as pathResolve } from "node:path";
import { isPlanView } from "../planView";

const activeWatchers = new Map<string, FSWatcher>();
const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

// Self-write suppression. saveFile / saveFileAs / flushPending call
// markSelfWrite(path) right after atomicWrite returns; the watcher's debounced
// callback checks isRecentSelfWrite(path) and skips dispatching when the change
// was caused by our own write. Without this, every save triggers a watcher
// event 500ms later and — if the user has started a new edit in that window —
// the dirty/active branch in handleExternalFileChange shows the
// ExternalEditToast as if a third party edited the file.
const selfWrites = new Map<string, { at: number; stamp: string | null }>();
const SELF_WRITE_WINDOW_MS = 2000;

/** Tells one version of the file from the next; null when it cannot be read. */
function stampOf(path: string): string | null {
	try {
		const { mtimeMs, size } = statSync(path);
		return `${mtimeMs}:${size}`;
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
	const own = selfWrites.get(path);
	if (own === undefined) return false;
	if (Date.now() - own.at < SELF_WRITE_WINDOW_MS)
		return stampOf(path) === own.stamp;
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
	const name = basename(filePath);
	const watcher = watch(dirname(filePath), (eventType, changed) => {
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
		stopWatching(filePath);
	});

	activeWatchers.set(filePath, watcher);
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
}

/**
 * Stop all active file watchers.
 */
export function stopAllWatchers(): void {
	for (const path of activeWatchers.keys()) {
		stopWatching(path);
	}
}

/**
 * Get the number of active file watchers.
 */
export function getActiveWatcherCount(): number {
	return activeWatchers.size;
}
