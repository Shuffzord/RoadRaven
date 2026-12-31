// Logging of the browser-mode host. The host runs inside the MCP server
// process, whose stdout is the MCP protocol stream: nothing here may write to
// stdout. So there is no console sink (LogTape's prints info and debug with
// console.info / console.debug, which are stdout in Node). Everything goes
// to a log file; errors and the host's own warnings also go to the embedder's
// `log` line writer, which the MCP server points at stderr.

import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
	compareLogLevel,
	configure,
	defaultTextFormatter,
	dispose,
	type Sink,
	withFilter,
} from "@logtape/logtape";
import { getLogDirectory, rotateLogFile } from "../bun/logging";

const LOG_FILENAME = "roadraven-host.log";

/**
 * Configure LogTape for the host. `reset` because a host may be started
 * again in a process that ran one before. Returns the shutdown, which
 * flushes and closes the log file.
 */
export async function setupHostLogging(
	log: (line: string) => void,
): Promise<() => Promise<void>> {
	const sinks: Record<string, Sink> = {
		// Errors from anywhere, and the host's own warnings. The shared modules
		// log every refused agent call as a warning; that is the file's business.
		embedder: withFilter(
			(record) => log(defaultTextFormatter(record).trimEnd()),
			(record) =>
				compareLogLevel(record.level, "error") >= 0 ||
				(record.level === "warning" &&
					record.category[0] === "roadraven" &&
					record.category[1] === "host"),
		),
	};
	let closeFile: () => Promise<void> = async () => undefined;
	try {
		const logDir = getLogDirectory();
		if (!existsSync(logDir)) mkdirSync(logDir, { recursive: true });
		const logFilePath = join(logDir, LOG_FILENAME);
		rotateLogFile(logFilePath);
		const file = createWriteStream(logFilePath, { flags: "a" });
		// A log file that cannot be written must not take the process down.
		file.on("error", () => undefined);
		sinks.file = (record) => {
			file.write(defaultTextFormatter(record));
		};
		closeFile = () => new Promise((resolve) => file.end(() => resolve()));
	} catch {
		// No writable log directory (a read-only home): the embedder's writer
		// still gets warnings and errors.
	}
	const everything = Object.keys(sinks);

	await configure({
		reset: true,
		sinks,
		loggers: [
			// The categories the desktop app logs under (src/bun/logging.ts
			// LOGGER_CONFIGS), since the host runs the same modules, plus the
			// logs a tab forwards (logMessage, "webview").
			{ category: ["bun"], lowestLevel: "debug", sinks: everything },
			{ category: ["roadraven"], lowestLevel: "debug", sinks: everything },
			{ category: ["webview"], lowestLevel: "debug", sinks: everything },
			// Without an entry for the meta logger LogTape attaches a console
			// sink to it and prints a notice with console.info: stdout.
			{
				category: ["logtape", "meta"],
				lowestLevel: "warning",
				sinks: everything,
			},
		],
	});

	return async () => {
		await dispose();
		await closeFile();
	};
}
