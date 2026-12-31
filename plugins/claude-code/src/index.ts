#!/usr/bin/env node
import { hostShipped } from "./embeddedHost";
import { parseCli, runServe } from "./serve";

const cli = parseCli(process.argv.slice(2), {
	stdinIsTty: process.stdin.isTTY === true,
	hostShipped: hostShipped(),
});
if (cli.mode === "init") {
	const { runInit } = await import("./init");
	await runInit(cli.args);
} else if (cli.mode === "plans") {
	const { runPlans } = await import("./plans/cli");
	runPlans(cli.args);
} else if (cli.mode === "serve") {
	process.exit(await runServe(cli));
} else {
	await import("./server");
}
