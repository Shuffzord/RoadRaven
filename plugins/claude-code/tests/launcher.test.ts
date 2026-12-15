import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { getUserDataDir } from "../src/userData";

const LAUNCHER = join(__dirname, "..", "launcher.mjs");
// The last line the app writes into every server file it installs
// (packages/desktop/src/bun/mcpInstaller.ts).
const VERSION_LINE = "// roadraven-mcp-version: ";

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

	const install = (version?: string) => {
		mkdirSync(join(serverPath, ".."), { recursive: true });
		const line = version ? `\n${VERSION_LINE}${version}\n` : "\n";
		writeFileSync(serverPath, `process.stdout.write("app server ran");${line}`);
	};

	it("runs the server the app installed in its user data folder", () => {
		install(pkg.version);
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

	it("refuses a server file without a version, as RoadRaven 0.9.2 and older wrote it", () => {
		install();
		const res = run();
		expect(res.status).toBe(1);
		expect(res.stdout).toBe("");
		expect(res.stderr).toContain(serverPath);
		expect(res.stderr).toContain("version unknown");
		expect(res.stderr).toContain(`update RoadRaven to ${pkg.version} or later`);
	});

	it("refuses a server older than this plugin", () => {
		install("0.0.1");
		const res = run();
		expect(res.status).toBe(1);
		expect(res.stdout).toBe("");
		expect(res.stderr).toContain(serverPath);
		expect(res.stderr).toContain("version 0.0.1");
		expect(res.stderr).toContain(`update RoadRaven to ${pkg.version} or later`);
	});

	it("runs a server newer than this plugin", () => {
		install("99.0.0");
		const res = run();
		expect(res.status).toBe(0);
		expect(res.stdout).toBe("app server ran");
	});
});
