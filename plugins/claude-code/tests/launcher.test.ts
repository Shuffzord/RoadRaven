import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getUserDataDir } from "../src/userData";

const LAUNCHER = join(__dirname, "..", "launcher.mjs");

describe("launcher.mjs (plugin MCP entry)", () => {
	let sandbox: string;
	let env: NodeJS.ProcessEnv;
	let serverPath: string;
	const saved = { ...process.env };

	beforeEach(() => {
		sandbox = mkdtempSync(join(tmpdir(), "rr-launcher-test-"));
		env = {
			...process.env,
			HOME: sandbox,
			USERPROFILE: sandbox,
			LOCALAPPDATA: sandbox,
			XDG_CONFIG_HOME: sandbox,
		};
		// Same overrides in this process, so getUserDataDir() resolves the
		// folder the launcher will look in on this platform.
		Object.assign(process.env, env);
		serverPath = join(getUserDataDir(), "mcp", "roadraven-mcp.mjs");
	});

	afterEach(() => {
		process.env = { ...saved };
		rmSync(sandbox, { recursive: true, force: true });
	});

	const run = () =>
		spawnSync(process.execPath, [LAUNCHER], { env, encoding: "utf8" });

	it("runs the server the app installed in its user data folder", () => {
		mkdirSync(join(serverPath, ".."), { recursive: true });
		writeFileSync(serverPath, 'process.stdout.write("app server ran");\n');
		const res = run();
		expect(res.status).toBe(0);
		expect(res.stdout).toBe("app server ran");
	});

	it("fails with an install hint when the app has not installed the server", () => {
		const res = run();
		expect(res.status).toBe(1);
		expect(res.stderr).toContain(serverPath);
		expect(res.stderr).toContain("Install RoadRaven 0.9.3 or later");
	});
});
