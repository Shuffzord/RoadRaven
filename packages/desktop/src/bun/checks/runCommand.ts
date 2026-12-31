// Runs one approved command (docs/node-proof.md, rules 3 and 11).
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cleanEnv, findProgram, windowsProgram } from "./programs";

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
		spawnSync(
			windowsProgram("taskkill.exe"),
			["/PID", String(child.pid), "/T", "/F"],
			{
				stdio: "ignore",
			},
		);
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

interface Launch {
	bin: string;
	args: string[];
	/** Windows: `args` are quoted already. */
	verbatim?: boolean;
}

/** Quoted for a program that reads its command line the usual Windows way. */
const quoted = (arg: string) => `"${arg.replace(/\\+$/, "$&$&")}"`;

/**
 * argv as the platform starts it, or why it cannot be: on Windows a `.cmd` shim
 * (npm, npx) needs cmd.exe, which takes off the outer quotes and would read some
 * characters as its own.
 */
export function launchOf(
	[name, ...args]: string[],
	platform: NodeJS.Platform = process.platform,
	find: (bin: string) => string | null = findProgram,
): Launch | string {
	const bin = find(name);
	if (!bin) return `There is no program ${name} on the PATH.`;
	if (platform !== "win32" || !/\.(cmd|bat)$/i.test(bin)) return { bin, args };
	const line = [bin, ...args];
	if (line.some((arg) => CMD_SPECIAL.test(arg)))
		return "The Windows command prompt would misread this command.";
	return {
		bin: windowsProgram("cmd.exe"),
		args: ["/d", "/s", "/c", `"${line.map(quoted).join(" ")}"`],
		verbatim: true,
	};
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
	const launch = launchOf(argv);
	if (typeof launch === "string") return Promise.resolve(failed(launch));
	return new Promise((resolve) => {
		const child = spawn(launch.bin, launch.args, {
			cwd,
			env: cleanEnv(),
			stdio: ["ignore", "pipe", "pipe"],
			// Its own process group, so that killTree reaches every descendant.
			detached: process.platform !== "win32",
			windowsHide: true,
			windowsVerbatimArguments: launch.verbatim,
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
