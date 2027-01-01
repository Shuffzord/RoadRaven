// mcpInstaller.ts — installs the RoadRaven MCP integration into a Claude Code
// and/or OpenCode user config (v0.6 Setup Wizard, multi-host as of v0.8).
//
// The wizard calls installMcpIntegration(hosts) which:
//   1. locates the bundled MCP server (packaged Resources, dev staging, or the
//      workspace build);
//   2. copies it to a stable path under the user data dir (so the registered
//      command survives app updates / moves);
//   3. for each targeted host, merges a `roadraven` server entry into that
//      host's config (~/.claude.json `mcpServers`, or
//      ~/.config/opencode/opencode.json `mcp`), preserving every other key
//      and every other server. OpenCode also gets the two skills, which
//      Claude Code has from the plugin (openCodeSkills.ts).
//
// The config-merge functions are kept pure and side-effect-free so they can be
// unit-tested without touching the real filesystem.

import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	type ClaudeCommand,
	commandLine,
	PLUGIN_INSTALL_STEPS,
} from "../../../../shared/claudePlugin";
import type {
	AppSettings,
	McpHost,
	McpInstallStep,
} from "../../../../shared/types";
import { APP_VERSION } from "./appVersion";
import { runClaudeSteps } from "./claudeCli";
import { installOpenCodeSkills, refreshOpenCodeSkills } from "./openCodeSkills";
import * as renameModule from "./renameSync";
import { getUserDataDir, loadSettings } from "./settings";

/** Key under `mcpServers` / `mcp` that RoadRaven owns. Only this key is ever touched. */
export const MCP_SERVER_NAME = "roadraven";

/** stdio MCP server entry shape, matching what Claude Code writes itself. */
export interface McpServerEntry {
	type: "stdio";
	command: string;
	args: string[];
	env: Record<string, string>;
}

/** OpenCode local MCP server entry shape (verified against opencode.json + docs). */
export interface OpenCodeServerEntry {
	type: "local";
	command: string[];
	enabled: boolean;
}

export interface McpInstallResult {
	ok: boolean;
	steps: McpInstallStep[];
	serverPath?: string;
	configPath?: string;
}

export interface SetupStatus {
	firstRun: boolean;
	claudeDetected: boolean;
	mcpServerAvailable: boolean;
	mcpInstalled: boolean;
	appVersion: string;
	openCodeDetected: boolean;
	openCodeInstalled: boolean;
	pluginInstalled: boolean;
}

function homeDir(): string {
	return process.env.HOME || process.env.USERPROFILE || "";
}

/** Claude Code's config dir: CLAUDE_CONFIG_DIR when set (as the CLI does), else ~/.claude. */
function claudeDir(): string {
	return process.env.CLAUDE_CONFIG_DIR || join(homeDir(), ".claude");
}

/** Path to the user-scope Claude Code config that stores global MCP servers. */
export function getClaudeConfigPath(): string {
	const dir = process.env.CLAUDE_CONFIG_DIR;
	return dir ? join(dir, ".claude.json") : join(homeDir(), ".claude.json");
}

/**
 * True if Claude Code appears to be installed for this user. We treat either
 * the config file or the ~/.claude directory as sufficient evidence.
 */
export function detectClaudeCode(): boolean {
	return existsSync(getClaudeConfigPath()) || existsSync(claudeDir());
}

/**
 * Path to the OpenCode config. OpenCode uses `~/.config` on Windows too. It
 * merges an opencode.jsonc next to this file, so RoadRaven leaves that alone.
 */
export function getOpenCodeConfigPath(): string {
	return join(homeDir(), ".config", "opencode", "opencode.json");
}

/**
 * True if OpenCode appears to be installed for this user. We treat either the
 * config file or the ~/.config/opencode directory as sufficient evidence.
 */
export function detectOpenCode(): boolean {
	return (
		existsSync(getOpenCodeConfigPath()) ||
		existsSync(join(homeDir(), ".config", "opencode"))
	);
}

/** Stable absolute path where the MCP server is installed for registration. */
export function getInstalledMcpServerPath(): string {
	// `.mjs` forces Node to treat the bundle as ESM regardless of any
	// package.json in the user data dir (the bun build output is ESM).
	return join(getUserDataDir(), "mcp", "roadraven-mcp.mjs");
}

/**
 * Locate the bundled MCP server source to copy from. Checked in priority order:
 *   1. ROADRAVEN_MCP_SERVER_PATH override (tests / power users)
 *   2. packaged app — copied into Resources/app/mcp by electrobun.config.ts
 *   3. dev — staged bundle in packages/desktop/assets/mcp
 *   4. from-source — the workspace plugin build output
 * Returns null when none exist (the wizard surfaces an actionable error).
 */
export function resolveBundledMcpServer(anchorDirs?: string[]): string | null {
	const candidates: string[] = [];
	const override = process.env.ROADRAVEN_MCP_SERVER_PATH;
	if (override) candidates.push(override);
	// Packaged app: anchor lookups to the running module / executable location,
	// NOT process.cwd() — a launched desktop app's cwd is the launch directory
	// (Finder / Start-menu / shortcut), not the app bundle. `import.meta.dir` is
	// the bundled Bun module's dir at runtime; it is undefined outside Bun (e.g.
	// under vitest), so it is filtered out there. Several walk-up shapes are
	// tried because the exact Resources layout must be confirmed against a real
	// packaged build (electrobun copies assets/mcp/index.js → mcp/index.js).
	const anchors =
		anchorDirs ??
		[import.meta.dir, dirname(process.execPath)].filter(
			(d): d is string => typeof d === "string" && d.length > 0,
		);
	for (const a of anchors) {
		candidates.push(resolve(a, "mcp/index.js"));
		candidates.push(resolve(a, "../mcp/index.js"));
		candidates.push(resolve(a, "../Resources/app/mcp/index.js"));
		candidates.push(resolve(a, "../Resources/mcp/index.js"));
	}
	// Dev / from-source, resolved against where the dev process was launched.
	const cwd = process.cwd();
	candidates.push(resolve(cwd, "assets/mcp/index.js"));
	candidates.push(resolve(cwd, "packages/desktop/assets/mcp/index.js"));
	candidates.push(resolve(cwd, "plugins/claude-code/dist/index.js"));
	candidates.push(resolve(cwd, "../../plugins/claude-code/dist/index.js"));
	return candidates.find((p) => existsSync(p)) ?? null;
}

/** The dev-mode checkout from settings (Preferences › Integrations), if set. */
function devCheckout(): string | undefined {
	return loadSettings().mcpServer?.devCheckout?.trim() || undefined;
}

/**
 * Dev mode: the installed server is a one-line stub that runs a local
 * checkout's MCP build, so every host (the Claude Code plugin included) picks
 * up the checkout without touching its own config.
 */
export function devServerStub(checkout: string): string {
	const entry = pathToFileURL(
		join(checkout, "plugins", "claude-code", "dist", "index.js"),
	).href;
	return `// Written by RoadRaven: MCP dev mode (Preferences > Integrations).\n// Build the checkout with: bun run --cwd plugins/claude-code build\nawait import(${JSON.stringify(entry)});\n`;
}

/**
 * Last line of every server file the app installs. The Claude Code plugin's
 * launcher (plugins/claude-code/launcher.mjs) reads it and refuses a server
 * older than the plugin; a file without it came from RoadRaven 0.9.2 or older.
 */
export const MCP_VERSION_LINE = `\n// roadraven-mcp-version: ${APP_VERSION}\n`;

/**
 * What the installed server file should hold: the dev stub when dev mode is
 * on, else the server bundled with this app, then MCP_VERSION_LINE. Null when
 * neither is available.
 */
function installedServerContent(
	source = resolveBundledMcpServer(),
): Buffer | null {
	const checkout = devCheckout();
	const server = checkout
		? Buffer.from(devServerStub(checkout), "utf-8")
		: source
			? readFileSync(source)
			: null;
	return server && Buffer.concat([server, Buffer.from(MCP_VERSION_LINE)]);
}

/**
 * True when the app's installed copy of the MCP server exists and is
 * byte-identical to what it should be (see installedServerContent). Never
 * throws — an unreadable file counts as not current.
 */
export function isInstalledMcpServerCurrent(): boolean {
	const dest = getInstalledMcpServerPath();
	try {
		const wanted = installedServerContent();
		return !!wanted && existsSync(dest) && wanted.equals(readFileSync(dest));
	} catch {
		return false;
	}
}

/**
 * Install or update the app's copy of the MCP server at startup (v0.9.3: also
 * when absent — the Claude Code plugin runs this copy, so it must exist even
 * if the Setup Wizard never ran). No host config is touched: registrations
 * point at the same path. MCP processes already running keep the old code
 * until their agent host restarts them.
 */
export function refreshInstalledMcpServer():
	| "installed"
	| "no-bundle"
	| "current"
	| "refreshed" {
	const dest = getInstalledMcpServerPath();
	const wanted = installedServerContent();
	if (!wanted) return "no-bundle";
	const existed = existsSync(dest);
	if (existed && wanted.equals(readFileSync(dest))) return "current";
	// Temp file + rename, like writeClaudeConfig, so a crash can't leave a
	// truncated server behind.
	mkdirSync(dirname(dest), { recursive: true });
	const tmp = `${dest}.roadraven-tmp`;
	writeFileSync(tmp, wanted);
	renameModule.renameWithRetry(tmp, dest);
	return existed ? "refreshed" : "installed";
}

/**
 * Where the OpenCode skills come from, go to and are recorded. The bundled
 * skills/ sits next to the server's folder, in the packaged app and in
 * plugins/claude-code alike.
 */
function openCodeSkillPaths(source: string): [string, string, string] {
	return [
		join(dirname(source), "..", "skills"),
		join(dirname(getOpenCodeConfigPath()), "skills"),
		join(getUserDataDir(), "opencode-skills.json"),
	];
}

/** Bring the OpenCode skills the wizard installed up to date at startup. */
export function refreshInstalledOpenCodeSkills(): McpInstallStep[] {
	const source = resolveBundledMcpServer();
	return source ? refreshOpenCodeSkills(...openCodeSkillPaths(source)) : [];
}

/** Build the stdio server entry that points Claude Code at our server file. */
export function buildMcpServerEntry(serverPath: string): McpServerEntry {
	// `node` must be on the PATH of the shell Claude Code spawns MCP servers in.
	// Safe assumption — Claude Code is itself a Node app — but note it is NOT
	// verified here: the wizard only checks the server file exists, not that it
	// runs, so a node-less host would fail later at MCP spawn time.
	return { type: "stdio", command: "node", args: [serverPath], env: {} };
}

/** Build the OpenCode local server entry that points OpenCode at our server file. */
export function buildOpenCodeServerEntry(
	serverPath: string,
): OpenCodeServerEntry {
	return { type: "local", command: ["node", serverPath], enabled: true };
}

/**
 * Pure merge: return a new config object with mcpServers.roadraven set to the
 * given server path, preserving all other keys and all other servers. `config`
 * is the parsed existing config, or null when no config file exists yet.
 */
export function mergeMcpConfig(
	config: Record<string, unknown> | null,
	serverPath: string,
): Record<string, unknown> {
	const base: Record<string, unknown> =
		config && typeof config === "object" ? { ...config } : {};
	const existing = base.mcpServers;
	const servers: Record<string, unknown> =
		existing && typeof existing === "object"
			? { ...(existing as Record<string, unknown>) }
			: {};
	servers[MCP_SERVER_NAME] = buildMcpServerEntry(serverPath);
	base.mcpServers = servers;
	return base;
}

/**
 * Pure merge: return a new config object with mcp.roadraven set to the given
 * server path, preserving all other keys (provider, autoupdate, permission,
 * ...) and all other servers. `config` is the parsed existing config, or null
 * when no config file exists yet.
 */
export function mergeOpenCodeConfig(
	config: Record<string, unknown> | null,
	serverPath: string,
): Record<string, unknown> {
	const base: Record<string, unknown> =
		config && typeof config === "object" ? { ...config } : {};
	const existing = base.mcp;
	const servers: Record<string, unknown> =
		existing && typeof existing === "object"
			? { ...(existing as Record<string, unknown>) }
			: {};
	servers[MCP_SERVER_NAME] = buildOpenCodeServerEntry(serverPath);
	base.mcp = servers;
	return base;
}

/**
 * Read + parse the Claude config. Returns null when the file does not exist.
 * THROWS on a corrupt file — callers must not overwrite a config they could
 * not parse, or the user's entire Claude Code setup would be destroyed.
 */
export function readClaudeConfig(): Record<string, unknown> | null {
	const path = getClaudeConfigPath();
	if (!existsSync(path)) return null;
	const raw = readFileSync(path, "utf-8");
	// Empty / whitespace-only file: nothing to preserve. Treat as absent (fresh
	// config) rather than corrupt, so the install proceeds instead of aborting.
	if (raw.trim() === "") return null;
	return JSON.parse(raw) as Record<string, unknown>;
}

/**
 * Read + parse the OpenCode config. Returns null when the file does not
 * exist. THROWS when the JSON fails to parse — callers must not overwrite a
 * config they could not safely read.
 */
export function readOpenCodeConfig(): Record<string, unknown> | null {
	const path = getOpenCodeConfigPath();
	if (!existsSync(path)) return null;
	const raw = readFileSync(path, "utf-8");
	if (raw.trim() === "") return null;
	return JSON.parse(raw) as Record<string, unknown>;
}

/**
 * Atomic-ish write via temp file + rename so a crash can't truncate the config.
 * Writes through a symlink to its real target (the link stays a link) and
 * keeps the target's permission bits — 0600 for a new file, since these
 * configs can hold tokens. chmod after write because umask trims the create
 * mode. Windows ignores the mode bits; the write itself is unchanged there.
 */
export function writeClaudeConfig(
	path: string,
	config: Record<string, unknown>,
): void {
	const exists = existsSync(path);
	const target = exists ? realpathSync(path) : path;
	const mode = exists ? statSync(target).mode & 0o777 : 0o600;
	const dir = dirname(target);
	if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
	const tmp = `${target}.roadraven-tmp`;
	// A temp file left by an earlier failed write is read-only when the target
	// was, and would make this open fail even after the target is fixed.
	rmSync(tmp, { force: true });
	writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, {
		encoding: "utf-8",
		mode,
	});
	chmodSync(tmp, mode);
	try {
		renameModule.renameWithRetry(tmp, target);
	} catch (e) {
		// Windows refuses to rename over a read-only target.
		rmSync(tmp, { force: true });
		throw e;
	}
}

/** True if roadraven is registered AND its server file still exists on disk. */
export function isMcpInstalled(): boolean {
	try {
		const config = readClaudeConfig();
		const servers = config?.mcpServers as
			| Record<string, McpServerEntry>
			| undefined;
		const entry = servers?.[MCP_SERVER_NAME];
		const serverPath = entry?.args?.[0];
		return typeof serverPath === "string" && existsSync(serverPath);
	} catch {
		// Corrupt config → treat as not installed (install will fail loudly).
		return false;
	}
}

/** True if roadraven is registered in OpenCode AND its server file still exists on disk. */
export function isOpenCodeMcpInstalled(): boolean {
	try {
		const config = readOpenCodeConfig();
		const servers = config?.mcp as
			| Record<string, OpenCodeServerEntry>
			| undefined;
		const entry = servers?.[MCP_SERVER_NAME];
		const serverPath = entry?.command?.[1];
		return typeof serverPath === "string" && existsSync(serverPath);
	} catch {
		// Corrupt config → treat as not installed (install will fail loudly).
		return false;
	}
}

/** Path to Claude Code's plugin install manifest (v2 shape). */
function getPluginInstallPath(): string {
	return join(claudeDir(), "plugins", "installed_plugins.json");
}

/**
 * True when the RoadRaven Claude Code plugin is installed — detected by any
 * `installed_plugins.json` key starting with "roadraven@" (the
 * `<plugin>@<marketplace>` format). A missing or corrupt file means false;
 * this never throws.
 */
export function detectPluginInstall(): boolean {
	try {
		const path = getPluginInstallPath();
		if (!existsSync(path)) return false;
		const raw = readFileSync(path, "utf-8");
		if (raw.trim() === "") return false;
		const parsed = JSON.parse(raw) as { plugins?: Record<string, unknown> };
		const plugins = parsed?.plugins;
		if (!plugins || typeof plugins !== "object") return false;
		return Object.keys(plugins).some((key) => key.startsWith("roadraven@"));
	} catch {
		return false;
	}
}

export function getSetupStatus(
	appVersion: string,
	settings: AppSettings,
): SetupStatus {
	return {
		firstRun: !settings.setup?.completed,
		claudeDetected: detectClaudeCode(),
		mcpServerAvailable: resolveBundledMcpServer() !== null,
		mcpInstalled: isMcpInstalled(),
		appVersion,
		openCodeDetected: detectOpenCode(),
		openCodeInstalled: isOpenCodeMcpInstalled(),
		pluginInstalled: detectPluginInstall(),
	};
}

/**
 * Register the RoadRaven MCP server with Claude Code (~/.claude.json).
 * Returns the "detect" + "register" steps and whether registration
 * succeeded, for installMcpIntegration to fold into the overall result.
 */
function registerClaudeHost(dest: string): {
	ok: boolean;
	steps: McpInstallStep[];
} {
	const steps: McpInstallStep[] = [];
	const claudeConfigPath = getClaudeConfigPath();
	const claudeDetected = detectClaudeCode();
	steps.push({
		id: "detect",
		label: "Detect Claude Code",
		status: claudeDetected ? "ok" : "skipped",
		detail: claudeDetected
			? claudeConfigPath
			: "No existing Claude Code config found — creating a new one.",
		host: "claude",
	});

	try {
		const existing = readClaudeConfig(); // throws on corrupt — do NOT overwrite
		const merged = mergeMcpConfig(existing, dest);
		writeClaudeConfig(claudeConfigPath, merged);
		steps.push({
			id: "register",
			label: "Register 'roadraven' MCP server",
			status: "ok",
			detail: claudeConfigPath,
			host: "claude",
		});
		return { ok: true, steps };
	} catch (e) {
		steps.push({
			id: "register",
			label: "Register 'roadraven' MCP server",
			status: "error",
			detail: `Could not update ${claudeConfigPath} (is it valid JSON?): ${String(e)}`,
			host: "claude",
		});
		return { ok: false, steps };
	}
}

/**
 * A note when the user's opencode.jsonc seems to hold another `roadraven`
 * entry (say from `opencode mcp add`): OpenCode prefers it over ours. A text
 * search, because the file may have comments; so the note says "may".
 */
function openCodeJsoncNote(dest: string): McpInstallStep[] {
	const path = `${getOpenCodeConfigPath()}c`;
	if (!existsSync(path)) return [];
	const text = readFileSync(path, "utf-8");
	if (
		!text.includes(`"${MCP_SERVER_NAME}"`) ||
		text.includes(JSON.stringify(dest))
	) {
		return [];
	}
	return [
		{
			id: "opencode-jsonc",
			label: "Another 'roadraven' MCP server (OpenCode)",
			status: "skipped",
			detail: `${path} may have its own 'roadraven' entry, which OpenCode then uses instead of this one. RoadRaven left it. To use the app's server, remove that entry and restart OpenCode.`,
			host: "opencode",
		},
	];
}

/**
 * Register the RoadRaven MCP server with OpenCode (~/.config/opencode/opencode.json).
 * Returns the "detect-opencode" + "register-opencode" steps and whether
 * registration succeeded, for installMcpIntegration to fold into the overall
 * result.
 */
function registerOpenCodeHost(dest: string): {
	ok: boolean;
	steps: McpInstallStep[];
} {
	const steps: McpInstallStep[] = [];
	const openCodeConfigPath = getOpenCodeConfigPath();
	const openCodeDetected = detectOpenCode();
	steps.push({
		id: "detect-opencode",
		label: "Detect OpenCode",
		status: openCodeDetected ? "ok" : "skipped",
		detail: openCodeDetected
			? openCodeConfigPath
			: "No existing OpenCode config found — creating a new one.",
		host: "opencode",
	});

	try {
		const existing = readOpenCodeConfig(); // throws on corrupt — do NOT overwrite
		const merged = mergeOpenCodeConfig(existing, dest);
		writeClaudeConfig(openCodeConfigPath, merged);
		steps.push({
			id: "register-opencode",
			label: "Register 'roadraven' MCP server (OpenCode)",
			status: "ok",
			detail: openCodeConfigPath,
			host: "opencode",
		});
		steps.push(...openCodeJsoncNote(dest));
		return { ok: true, steps };
	} catch (e) {
		const snippet = JSON.stringify({
			mcp: { [MCP_SERVER_NAME]: buildOpenCodeServerEntry(dest) },
		});
		steps.push({
			id: "register-opencode",
			label: "Register 'roadraven' MCP server (OpenCode)",
			status: "error",
			detail: `Could not update ${openCodeConfigPath}: ${String(e)}. Add this to its "mcp" key by hand: ${snippet}`,
			host: "opencode",
		});
		return { ok: false, steps };
	}
}

/** Runs `claude` commands as wizard steps — runClaudeSteps, or a fake in tests. */
export type ClaudeStepsRunner = (
	steps: readonly ClaudeCommand[],
) => Promise<McpInstallStep[]>;

const DEDUPE_LABEL = "Remove the duplicate 'roadraven' MCP server";

/**
 * Once the plugin provides the MCP server, drop the wizard's own
 * `mcpServers.roadraven` entry — only when it points at our installed server.
 * Someone else's `roadraven` entry is left alone with advice. Returns null
 * when there is nothing to remove.
 */
export function removeWizardMcpEntry(): McpInstallStep | null {
	const path = getClaudeConfigPath();
	const step = (status: McpInstallStep["status"], detail: string) =>
		({
			id: "dedupe",
			label: DEDUPE_LABEL,
			status,
			detail,
			host: "claude",
		}) as const;
	try {
		const config = readClaudeConfig(); // throws on corrupt — do NOT overwrite
		const servers = config?.mcpServers as
			| Record<string, McpServerEntry>
			| undefined;
		const entry = servers?.[MCP_SERVER_NAME];
		if (!config || !servers || !entry) return null;
		if (entry.args?.[0] !== getInstalledMcpServerPath()) {
			return step(
				"skipped",
				`Another 'roadraven' MCP server is set up in ${path}, so RoadRaven left it. To avoid having the tools twice, run in a terminal: claude mcp remove roadraven -s user`,
			);
		}
		const { [MCP_SERVER_NAME]: _ours, ...rest } = servers;
		writeClaudeConfig(path, { ...config, mcpServers: rest });
		return step("ok", path);
	} catch (e) {
		return step("error", `Could not update ${path}: ${String(e)}`);
	}
}

/** The plain-words step shown when the plugin could not be installed. */
function pluginFallbackStep(
	failed: McpInstallStep | undefined,
): McpInstallStep {
	const reason = failed?.detail
		? `${failed.label}: ${failed.detail}`
		: failed?.label;
	return {
		id: "plugin-fallback",
		label: "Install the RoadRaven plugin yourself",
		status: "skipped",
		detail: `The plugin was not installed (${reason ?? "unknown error"}). RoadRaven set up its MCP server instead, so the tools still work. To also get the skills and the terminal pane, run these in a terminal:\n${commandLine(PLUGIN_INSTALL_STEPS)}`,
		host: "claude",
	};
}

/**
 * Claude Code: install the RoadRaven plugin with the `claude` CLI. On success
 * the plugin brings the MCP server, so the wizard's own entry is removed; on
 * failure fall back to registering the entry, plus the commands to run.
 */
async function installClaudeHost(
	dest: string,
	runSteps: ClaudeStepsRunner,
): Promise<{ ok: boolean; steps: McpInstallStep[] }> {
	const pluginSteps = await runSteps(PLUGIN_INSTALL_STEPS);
	const failed = pluginSteps.find((s) => s.status === "error");
	if (pluginSteps.length > 0 && !failed) {
		const dedupe = removeWizardMcpEntry();
		const steps = dedupe ? [...pluginSteps, dedupe] : pluginSteps;
		return { ok: dedupe?.status !== "error", steps };
	}
	const registered = registerClaudeHost(dest);
	return {
		ok: registered.ok,
		steps: [...pluginSteps, pluginFallbackStep(failed), ...registered.steps],
	};
}

/**
 * Install (or refresh) the RoadRaven MCP integration for the given hosts.
 * Idempotent: re-running re-copies the server file and re-writes the same
 * registration(s). Each step is recorded so the wizard can render live
 * progress. `hosts` omitted means every detected host; when explicitly given
 * (the wizard only offers detected hosts, per row checkbox), those hosts are
 * targeted regardless of current detection — same as the pre-v0.8 behaviour
 * for Claude Code, which registers even when no prior config was detected.
 * For Claude Code the RoadRaven plugin is installed with the `claude` CLI
 * first (see installClaudeHost); the MCP entry is only the fallback.
 * `configPath` in the result always points at the Claude config (back-compat
 * with pre-v0.8 callers), regardless of which hosts were targeted.
 */
export async function installMcpIntegration(
	hosts?: McpHost[],
	runSteps: ClaudeStepsRunner = runClaudeSteps,
): Promise<McpInstallResult> {
	const steps: McpInstallStep[] = [];

	const source = resolveBundledMcpServer();
	if (!source) {
		steps.push({
			id: "locate",
			label: "Locate RoadRaven MCP server",
			status: "error",
			detail:
				"Bundled MCP server not found. Build it with " +
				"`bun run --cwd plugins/claude-code build`, or reinstall RoadRaven.",
		});
		return { ok: false, steps };
	}
	steps.push({
		id: "locate",
		label: "Locate RoadRaven MCP server",
		status: "ok",
		detail: source,
	});

	const dest = getInstalledMcpServerPath();
	try {
		mkdirSync(dirname(dest), { recursive: true });
		writeFileSync(dest, installedServerContent(source) as Buffer);
		steps.push({
			id: "copy",
			label: "Install MCP server files",
			status: "ok",
			detail: dest,
		});
	} catch (e) {
		steps.push({
			id: "copy",
			label: "Install MCP server files",
			status: "error",
			detail: String(e),
		});
		return { ok: false, steps };
	}

	// `hosts` omitted: default to every detected host, plus Claude Code
	// unconditionally — pre-v0.8 callers always targeted Claude regardless of
	// detection (a fresh machine with no ~/.claude.json yet still gets one
	// created), so detection there is informational, not a gate. OpenCode is
	// new in v0.8 and opt-in: only targeted by default when actually detected.
	const targetHosts: McpHost[] =
		hosts ?? (detectOpenCode() ? ["claude", "opencode"] : ["claude"]);

	let ok = true;

	if (targetHosts.includes("claude")) {
		const claude = await installClaudeHost(dest, runSteps);
		steps.push(...claude.steps);
		if (!claude.ok) ok = false;
	}

	if (targetHosts.includes("opencode")) {
		const openCode = registerOpenCodeHost(dest);
		const skills = installOpenCodeSkills(...openCodeSkillPaths(source));
		steps.push(...openCode.steps, ...skills);
		if (!openCode.ok || skills.some((s) => s.status === "error")) ok = false;
	}

	return { ok, steps, serverPath: dest, configPath: getClaudeConfigPath() };
}
