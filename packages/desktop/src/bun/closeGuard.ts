import { bunLogger } from "./logging";
import type { WillCloseEvent } from "./platform/window";

export const CONFIRM_CLOSE_TIMEOUT_MS = 3000;

/** `asking`: the user has not decided yet, ask again. */
type CloseAnswer = { allow: boolean; asking?: boolean };

export interface CloseGuardDeps {
	/** Ask the renderer whether the window may close (webview confirmClose). */
	confirmClose: () => Promise<CloseAnswer>;
	/** Close the window programmatically (platform closeMainWindow). */
	closeWindow: () => void;
	timeoutMs?: number;
}

export interface CloseGuard {
	/** Handler for a request to close the window or quit the app. */
	onCloseRequest: (event: WillCloseEvent) => void;
	/**
	 * Asks before something else ends the app (an update's restart). Null: the
	 * user said no. Otherwise closing is approved until the returned function
	 * is called, for a restart that did not happen.
	 */
	confirm: () => Promise<(() => void) | null>;
}

/**
 * Window close guard (v0.8.2 A1).
 *
 * The devkit's should-close callback (sdks/main/proc/native.ts:2634-2645)
 * emits `will-close` through Node's EventEmitter and reads
 * `event.responseWasSet` / `event.response.allow` immediately after emit —
 * handlers are NOT awaited, so the renderer cannot be consulted inline.
 * Fallback path: the first will-close answers { allow: false }, asks the
 * renderer asynchronously, and on approval closes the window programmatically
 * (BrowserWindow#close → ffi closeWindow, native.ts:1534, which bypasses the
 * should-close callback). `closeApproved` covers a platform that routes that
 * close back through will-close: the second event then answers allow.
 *
 * A renderer that times out or throws is treated as allow so it can never
 * trap the user in the window. The time limit is for a renderer that is gone,
 * not for the user: while its dialog is open the renderer answers `asking`,
 * and it is asked again until there is a verdict.
 */
export function createCloseGuard(deps: CloseGuardDeps): CloseGuard {
	const timeoutMs = deps.timeoutMs ?? CONFIRM_CLOSE_TIMEOUT_MS;
	let closeApproved = false;
	let confirmInFlight = false;

	async function confirm(): Promise<(() => void) | null> {
		if (confirmInFlight) return null;
		confirmInFlight = true;
		closeApproved = await askUntilDecided(deps.confirmClose, timeoutMs);
		confirmInFlight = false;
		if (!closeApproved) return null;
		return () => {
			closeApproved = false;
		};
	}

	return {
		confirm,
		onCloseRequest: (event) => {
			event.response = { allow: closeApproved };
			if (closeApproved) return;
			void confirm().then((approved) => {
				if (approved) deps.closeWindow();
			});
		},
	};
}

async function askUntilDecided(
	confirmClose: CloseGuardDeps["confirmClose"],
	timeoutMs: number,
): Promise<boolean> {
	let answer = await confirmWithTimeout(confirmClose, timeoutMs);
	while (answer.asking) {
		answer = await confirmWithTimeout(confirmClose, timeoutMs);
	}
	return answer.allow;
}

async function confirmWithTimeout(
	confirmClose: CloseGuardDeps["confirmClose"],
	timeoutMs: number,
): Promise<CloseAnswer> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<CloseAnswer>((resolve) => {
		timer = setTimeout(() => {
			bunLogger.warn`confirmClose: renderer silent for ${timeoutMs}ms; allowing close`;
			resolve({ allow: true });
		}, timeoutMs);
	});
	const answer = confirmClose().catch((err): CloseAnswer => {
		bunLogger.error`confirmClose failed: ${String(err)}; allowing close`;
		return { allow: true };
	});
	try {
		return await Promise.race([answer, timeout]);
	} finally {
		clearTimeout(timer);
	}
}
