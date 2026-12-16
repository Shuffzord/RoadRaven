import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

	const run = (launcher = LAUNCHER) =>
		spawnSync(process.execPath, [launcher], { env, encoding: "utf8" });

	// A copy of the launcher in a plugin folder whose package.json says
	// `version`, as a plugin update that reached the user before the app's.
	const runAsPlugin = (version: string) => {
		const plugin = join(sandbox, "plugin");
		mkdirSync(join(plugin, "src"), { recursive: true });
		copyFileSync(LAUNCHER, join(plugin, "launcher.mjs"));
		copyFileSync(
			join(__dirname, "..", "src", "userData.ts"),
			join(plugin, "src", "userData.ts"),
		);
		writeFileSync(
			join(plugin, "package.json"),
			JSON.stringify({ type: "module", version }),
		);
		return run(join(plugin, "launcher.mjs"));
	};

	const install = (version?: string) => {
		mkdirSync(join(serverPath, ".."), { recursive: true });
		const line = version ? `\n${VERSION_LINE}${version}\n` : "\n";
		writeFileSync(serverPath, `process.stdout.write("app server ran");${line}`);
	};

	it("runs the server the app installed in its user data folder", () => {
		install("0.9.3");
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
		expect(res.stderr).toContain("install RoadRaven 0.9.3 or later");
	});

	it.each([
		"0.9.2",
		"0.9.4",
	])("refuses a server written by RoadRaven 0.9.2, naming the minimum (plugin %s)", (plugin) => {
		install("0.9.2");
		const res = runAsPlugin(plugin);
		expect(res.status).toBe(1);
		expect(res.stdout).toBe("");
		expect(res.stderr).toContain(serverPath);
		expect(res.stderr).toContain("version 0.9.2");
		expect(res.stderr).toContain("install RoadRaven 0.9.3 or later");
	});

	it.each([
		"0.9.4",
		"0.10.0",
	])("runs a server written by RoadRaven 0.9.3 under a later plugin (%s)", (plugin) => {
		install("0.9.3");
		const res = runAsPlugin(plugin);
		expect(res.status).toBe(0);
		expect(res.stdout).toBe("app server ran");
	});

	it("runs a server newer than this plugin", () => {
		install("99.0.0");
		const res = run();
		expect(res.status).toBe(0);
		expect(res.stdout).toBe("app server ran");
	});
});
