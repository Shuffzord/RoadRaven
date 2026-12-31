/**
 * Native save-file dialog via shell-out to the OS-provided dialog tool:
 *   - Windows → PowerShell + System.Windows.Forms.SaveFileDialog
 *   - macOS   → osascript + NSSavePanel
 *   - Linux   → zenity --file-selection --save
 *
 * These are the standard documented invocation patterns from each platform's
 * own docs (Microsoft System.Windows.Forms, Apple AppKit, GNOME zenity).
 * Pattern referenced from nativefiledialog-for-bun's script fallbacks
 * (https://github.com/Catharacta/nativefiledialog-for-bun) when designing this
 * module; no code copied.
 *
 * Workaround for Electrobun issue #233 (Utils.saveFileDialog not yet implemented):
 *   https://github.com/blackboardsh/electrobun/issues/233
 *
 * Used by saveFileAs RPC handler in bun/index.ts (EDIT-17 File>New flow).
 */

import { spawn } from "bun";

export interface FileFilter {
	name: string;
	extensions: string[];
}

export interface SaveDialogOptions {
	title?: string;
	defaultPath?: string;
	defaultName?: string;
	filters?: FileFilter[];
}

/**
 * Pop a native save-file dialog. Returns the chosen absolute path, or null
 * if the user cancelled / the spawn failed.
 *
 * Async (non-blocking on the Bun event loop) — RPC + autosave keep ticking
 * while the modal is open in the OS-side process.
 */
export async function nativeSaveDialog(
	options: SaveDialogOptions = {},
): Promise<string | null> {
	switch (process.platform) {
		case "win32":
			return saveFileWindows(options);
		case "darwin":
			return saveFileMacOS(options);
		case "linux":
			return saveFileLinux(options);
		default:
			throw new Error(
				`nativeSaveDialog: platform ${process.platform} is not supported`,
			);
	}
}

// ─── Windows ──────────────────────────────────────────────────────────────────

async function saveFileWindows(
	options: SaveDialogOptions,
): Promise<string | null> {
	const filterStr = formatWindowsFilter(options.filters);
	const titleLine = options.title
		? `$dialog.Title = '${escapePs(options.title)}'`
		: "";
	const initialDirLine = options.defaultPath
		? `$dialog.InitialDirectory = '${escapePs(options.defaultPath)}'`
		: "";
	const fileNameLine = options.defaultName
		? `$dialog.FileName = '${escapePs(options.defaultName)}'`
		: "";

	const script = [
		"Add-Type -AssemblyName System.Windows.Forms",
		"$dialog = New-Object System.Windows.Forms.SaveFileDialog",
		titleLine,
		initialDirLine,
		fileNameLine,
		`$dialog.Filter = '${escapePs(filterStr)}'`,
		"$dialog.OverwritePrompt = $true",
		"$dialog.AddExtension = $true",
		"$res = $dialog.ShowDialog()",
		"if ($res -eq 'OK') { $dialog.FileName }",
	]
		.filter(Boolean)
		.join("\n");

	return runDialog(["powershell", "-NoProfile", "-Command", script]);
}

function formatWindowsFilter(filters?: FileFilter[]): string {
	if (!filters || filters.length === 0) return "All Files (*.*)|*.*";
	return filters
		.map((f) => {
			const exts = f.extensions.map((e) => `*.${e}`).join(";");
			return `${f.name} (${exts})|${exts}`;
		})
		.join("|");
}

// ─── macOS ────────────────────────────────────────────────────────────────────

async function saveFileMacOS(
	options: SaveDialogOptions,
): Promise<string | null> {
	return runDialog([
		"osascript",
		"-l",
		"JavaScript",
		"-e",
		macSaveScript(options),
	]);
}

/**
 * Opens an NSSavePanel and returns the chosen path, "" on cancel. Exported for
 * tests.
 *
 * Not AppleScript's `choose file name`: on macOS 15 and 26 its window opens
 * without the keyboard, so what the user types lands in the roadmap behind it.
 */
export function macSaveScript(options: SaveDialogOptions): string {
	const extensions = options.filters?.flatMap((f) => f.extensions) ?? [];
	// JSON is valid JavaScript, so no value can end its string.
	const js = JSON.stringify;
	return [
		'ObjC.import("AppKit");',
		"const app = $.NSApplication.sharedApplication;",
		"app.setActivationPolicy(1);", // accessory: may take the keyboard, no Dock icon
		// Cmd+X/C/V/A work only through a menu, also in a process that shows none.
		"const edit = $.NSMenu.alloc.initWithTitle('Edit');",
		"for (const [name, action, key] of [['Cut', 'cut:', 'x'], ['Copy', 'copy:', 'c'], ['Paste', 'paste:', 'v'], ['Select All', 'selectAll:', 'a']]) edit.addItemWithTitleActionKeyEquivalent(name, action, key);",
		"const bar = $.NSMenu.alloc.init;",
		"bar.addItem($.NSMenuItem.alloc.init);",
		"bar.itemAtIndex(0).submenu = edit;",
		"app.mainMenu = bar;",
		"const panel = $.NSSavePanel.savePanel;",
		options.title && `panel.message = ${js(options.title)};`,
		options.defaultName &&
			`panel.nameFieldStringValue = ${js(options.defaultName)};`,
		options.defaultPath &&
			`panel.directoryURL = $.NSURL.fileURLWithPath(${js(options.defaultPath)});`,
		extensions.length > 0 && `panel.allowedFileTypes = $(${js(extensions)});`,
		"app.activateIgnoringOtherApps(true);",
		'panel.runModal == 1 ? panel.URL.path.js : "";',
	]
		.filter(Boolean)
		.join("\n");
}

// ─── Linux ────────────────────────────────────────────────────────────────────

async function saveFileLinux(
	options: SaveDialogOptions,
): Promise<string | null> {
	const args = ["--file-selection", "--save", "--confirm-overwrite"];
	if (options.title) args.push(`--title=${options.title}`);
	if (options.defaultPath) args.push(`--filename=${options.defaultPath}/`);
	if (options.defaultName) args.push(`--filename=${options.defaultName}`);
	if (options.filters) {
		for (const f of options.filters) {
			const exts = f.extensions.map((e) => `*.${e}`).join(" ");
			args.push(`--file-filter=${f.name} | ${exts}`);
		}
	}
	return runDialog(["zenity", ...args]);
}

// ─── Shared spawn + parse ────────────────────────────────────────────────────

async function runDialog(cmd: string[]): Promise<string | null> {
	try {
		const proc = spawn(cmd, { stdout: "pipe", stderr: "pipe" });
		const exitCode = await proc.exited;
		const output = (await new Response(proc.stdout).text()).trim();
		// Non-zero exit on cancel is normal for zenity (1 = cancel), so empty
		// output is a cancel whatever the exit code. osascript exits 0 on cancel:
		// a non-zero exit there is a broken script.
		if (!output && exitCode !== 0 && cmd[0] === "osascript") {
			throw new Error((await new Response(proc.stderr).text()).trim());
		}
		if (!output) return null;
		// Successful dialogs always return the path on stdout; if exit was
		// non-zero AND we got output, log but still return the path.
		if (exitCode !== 0) {
			const stderr = await new Response(proc.stderr).text();
			console.warn(
				`[nativeSaveDialog] non-zero exit (${exitCode}) but got path: ${stderr.trim()}`,
			);
		}
		return output;
	} catch (err) {
		throw new Error(
			`nativeSaveDialog spawn failed (${cmd[0]}): ${String(err)}`,
		);
	}
}

// ─── Escapes ─────────────────────────────────────────────────────────────────

function escapePs(str: string): string {
	return str.replace(/'/g, "''");
}
