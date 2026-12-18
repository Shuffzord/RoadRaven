import { renameSync } from "node:fs";

/**
 * Windows refuses a rename onto an existing file with EPERM while antivirus
 * or the indexer briefly holds it. Measured on Windows 11 under full test-suite
 * load: 17 refusals in 4000 renames, every one cleared on the first retry,
 * within 21 ms. Three retries of up to 100 ms leave a wide margin.
 */
const RETRY_DELAYS_MS = [25, 50, 100];

function sleepSync(ms: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * `node:fs.renameSync`, retried while Windows reports EPERM. Kept in its own
 * module so tests can spy on it via `vi.spyOn(renameModule, "renameWithRetry")`.
 * (ESM namespaces for native modules like `node:fs` are not configurable, so
 * wrapping the call in a plain JS module is the cleanest route to inject a
 * rename failure.) `rename` is injectable for the same reason.
 */
export function renameWithRetry(
	from: string,
	to: string,
	rename: (from: string, to: string) => void = renameSync,
): void {
	for (const delay of RETRY_DELAYS_MS) {
		try {
			rename(from, to);
			return;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EPERM") throw err;
			sleepSync(delay);
		}
	}
	rename(from, to);
}
