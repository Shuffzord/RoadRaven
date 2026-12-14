#!/usr/bin/env node
// The Claude Code plugin's MCP entry point (v0.9.3). It runs the MCP server
// that the RoadRaven desktop app installs and keeps current in its user data
// folder, so the plugin and the app always run the same server version, even
// when the plugin itself was not updated. Run straight from the plugin folder
// with no build step: Node >= 24 strips the types from userData.ts.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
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

await import(pathToFileURL(server).href);
