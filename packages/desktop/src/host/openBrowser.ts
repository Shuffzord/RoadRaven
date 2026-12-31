import { spawn } from "node:child_process";
import { getLogger } from "@logtape/logtape";

const log = getLogger(["roadraven", "host", "open"]);

/** The command that hands `target` (a URL or a directory) to the OS default handler. */
export function openCommand(
	target: string,
	platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
	if (platform === "darwin") return { command: "open", args: [target] };
	if (platform === "win32") {
		// What `start <url>` does, without cmd.exe in between: cmd re-parses
		// its command line, so a URL holding `&` or `"` could run a command.
		return {
			command: "rundll32",
			args: ["url.dll,FileProtocolHandler", target],
		};
	}
	return { command: "xdg-open", args: [target] };
}

/**
 * Opens `target` with the OS default handler (a URL: the default browser).
 * Detached and unwaited: the opener may outlive this process, and a missing
 * one (headless Linux has no xdg-open) is logged, never thrown.
 */
export function openInDefaultApp(target: string): { ok: boolean } {
	const { command, args } = openCommand(target);
	try {
		const child = spawn(command, args, { detached: true, stdio: "ignore" });
		// Asynchronous failure (ENOENT): without a listener it would be an
		// uncaught 'error' event.
		child.on("error", (err) => {
			log.warn`could not run ${command}: ${String(err)}`;
		});
		child.unref();
		return { ok: true };
	} catch (err) {
		log.warn`could not run ${command}: ${String(err)}`;
		return { ok: false };
	}
}
