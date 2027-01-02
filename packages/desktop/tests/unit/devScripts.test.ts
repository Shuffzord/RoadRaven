import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import workspace from "../../../../package.json";
import desktop from "../../package.json";

// Exercise the real Bun script routing in an empty checkout. Stand-ins for
// builders and Electrobun check copy inputs without opening an app or server.
const toolSource = `
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const [tool, ...args] = process.argv.slice(2);
appendFileSync("steps.jsonl", JSON.stringify([tool, ...args]) + "\\n");
if (tool === "renderer") {
	mkdirSync("dist/assets", { recursive: true });
	writeFileSync("dist/index.html", "<html></html>");
} else if (tool === "mcp") {
	mkdirSync("assets/mcp", { recursive: true });
	writeFileSync("assets/mcp/index.js", "export {};");
} else if (tool === "electrobun") {
	for (const path of ["assets/mcp/index.js", "dist/index.html", "dist/assets"])
		assert.ok(existsSync(path), "required source is missing: " + path);
}
`;

describe("desktop development scripts", () => {
	let base: string;
	let app: string;

	beforeEach(() => {
		base = mkdtempSync(join(tmpdir(), "rr-dev-scripts-"));
		app = join(base, "packages", "desktop");
		mkdirSync(app, { recursive: true });
		writeFileSync(join(base, "package.json"), JSON.stringify(workspace));
		writeFileSync(join(app, "tool.mjs"), toolSource);
		// Keep the real concurrently runner for dev:hmr; the fixture hmr exits.
		symlinkSync(
			resolve(__dirname, "../../node_modules"),
			join(app, "node_modules"),
			process.platform === "win32" ? "junction" : "dir",
		);
		const scripts = Object.fromEntries(
			Object.entries(desktop.scripts).map(([name, command]) => [
				name,
				command
					.replace(/\bvite build\b/g, "bun tool.mjs renderer")
					.replace(/\belectrobun\b/g, "bun tool.mjs electrobun"),
			]),
		);
		scripts["build:mcp"] = "bun tool.mjs mcp";
		scripts.hmr = "bun tool.mjs hmr";
		writeFileSync(join(app, "package.json"), JSON.stringify({ scripts }));
	});

	afterEach(() => {
		rmSync(base, { recursive: true, force: true });
	});

	it.each([
		"start",
		"dev",
		"dev:hmr",
		"dev:bun",
	])("%s builds each required copy input once before Electrobun starts", (script) => {
		const result = spawnSync("bun", ["run", script], {
			cwd: script === "dev:bun" ? app : base,
			encoding: "utf-8",
			timeout: 10_000,
		});
		expect(result.status, result.stdout + result.stderr).toBe(0);
		const steps: string[][] = readFileSync(join(app, "steps.jsonl"), "utf-8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		for (const tool of ["renderer", "mcp", "electrobun"])
			expect(steps.filter((step) => step[0] === tool)).toHaveLength(1);
		expect(steps.find((step) => step[0] === "electrobun")).toEqual([
			"electrobun",
			"dev",
			...(script === "dev" ? ["--watch"] : []),
		]);
		expect(steps.filter((step) => step[0] === "hmr")).toHaveLength(
			script === "dev:hmr" ? 1 : 0,
		);
	});
});
