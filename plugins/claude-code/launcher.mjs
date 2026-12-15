#!/usr/bin/env node
// The Claude Code plugin's MCP entry point (v0.9.3). It runs the MCP server
// that the RoadRaven desktop app installs and keeps current in its user data
// folder, so the plugin and the app always run the same server version, even
// when the plugin itself was not updated. Run straight from the plugin folder
// with no build step: Node >= 24 strips the types from userData.ts.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pkg from "./package.json" with { type: "json" };
import { getUserDataDir } from "./src/userData.ts";

const server = join(getUserDataDir(), "mcp", "roadraven-mcp.mjs");

if (!existsSync(server)) {
	console.error(
		`RoadRaven: MCP server not found at ${server}.\n` +
			"The Claude Code plugin runs the MCP server that the RoadRaven desktop app installs. " +
			"Install RoadRaven 0.9.3 or later (https://github.com/Shuffzord/RoadRaven#install), " +
			"launch it once, then restart Claude Code.",
	);
	process.exit(1);
}

// The app ends every server file it installs with this line (mcpInstaller.ts).
// A file without it came from RoadRaven 0.9.2 or older, whose server drops
// options this plugin's skills use, so it counts as too old.
const found = readFileSync(server, "utf8").match(
	/\n\/\/ roadraven-mcp-version: (\S+)\s*$/,
)?.[1];
const parts = (v) => v.split("-")[0].split(".").map(Number);
const older = (a, b) => {
	const [x, y] = [parts(a), parts(b)];
	const i = [0, 1, 2].find((k) => x[k] !== y[k]);
	return i !== undefined && x[i] < y[i];
};
if (!found || older(found, pkg.version)) {
	console.error(
		`RoadRaven: the MCP server at ${server} is version ${found ?? "unknown"}, ` +
			`older than this plugin needs, so update RoadRaven to ${pkg.version} or later, ` +
			"launch it once, then restart Claude Code.",
	);
	process.exit(1);
}

await import(pathToFileURL(server).href);
