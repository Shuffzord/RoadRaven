// Runs one approved command (docs/node-proof.md, rules 3 and 11).
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cleanEnv, findProgram } from "./programs";

const OUTPUT_KEPT = 4000;
/** A grandchild can hold the pipes open after the command has ended. */
const PIPE_GRACE_MS = 1000;

export interface CommandResult {
	/** Null when the command could not be started or was killed. */
	exitCode: number | null;
	timedOut: boolean;
	output: string;
}

const running = new Set<ChildProcess>();

/** Kill the command and everything it started. */
function killTree(child: ChildProcess): void {
	if (child.pid === undefined) return;
	if (process.platform === "win32") {
		spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
			stdio: "ignore",
		});
		return;
	}
	try {
		process.kill(-child.pid, "SIGKILL");
	} catch {
		// The group is already gone.
	}
}

/** The app is quitting: no check outlives it. */
export function killRunningChecks(): void {
	for (const child of running) killTree(child);
}

// cmd.exe reads these in a command line even inside quotes.
const CMD_SPECIAL = /[&|<>^%!"\r\n]/;

/**
 * argv as the platform starts it: on Windows a `.cmd` shim (npm, npx) needs
 * cmd.exe. Null when cmd.exe would read an argument as something else.
 */
export function platformArgv(
	argv: string[],
	platform: NodeJS.Platform = process.platform,
	find: (bin: string) => string = findProgram,
): string[] | null {
	const line = [find(argv[0]), ...argv.slice(1)];
	if (platform !== "win32" || !/\.(cmd|bat)$/i.test(line[0])) return line;
	if (line.some((arg) => CMD_SPECIAL.test(arg))) return null;
	return ["cmd.exe", "/d", "/c", ...line];
}

export function runCommand(
	argv: string[],
	cwd: string,
	timeoutMs: number,
): Promise<CommandResult> {
	const failed = (output: string): CommandResult => ({
		exitCode: null,
		timedOut: false,
		output,
	});
	const [bin, ...args] = platformArgv(argv) ?? [];
	if (bin === undefined)
		return Promise.resolve(
			failed("The Windows command prompt would misread this command."),
		);
	return new Promise((resolve) => {
		const child = spawn(bin, args, {
			cwd,
			env: cleanEnv(),
			stdio: ["ignore", "pipe", "pipe"],
			// Its own process group, so that killTree reaches every descendant.
			detached: process.platform !== "win32",
			windowsHide: true,
		});
		running.add(child);
		let output = "";
		let timedOut = false;
		const keep = (chunk: Buffer) => {
			output = (output + chunk.toString()).slice(-OUTPUT_KEPT);
		};
		child.stdout.on("data", keep);
		child.stderr.on("data", keep);
		const deadline = setTimeout(() => {
			timedOut = true;
			killTree(child);
		}, timeoutMs);
		const finish = (result: CommandResult) => {
			clearTimeout(deadline);
			running.delete(child);
			resolve(result);
		};
		child.on("error", (err) => finish(failed(err.message)));
		child.on("exit", (exitCode) => {
			const done = () => finish({ exitCode, timedOut, output });
			const grace = setTimeout(done, PIPE_GRACE_MS);
			child.on("close", () => {
				clearTimeout(grace);
				done();
			});
			killTree(child);
		});
	});
}
