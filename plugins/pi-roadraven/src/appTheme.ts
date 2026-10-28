// The pane's palette when it follows the RoadRaven app, as the Claude Code HUD's loadPalette does:
// the theme id from the app's settings.json, its colours from <userData>/themes/<id>.json, else the
// bundled copy of that theme, else AMBER. Read synchronously and cheaply on every poll: the files
// are only parsed again when their modification time (or the chosen theme) changes.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AMBER, type ThemeFile, toPalette } from "@roadraven/hud-core/theme";
import type { HudPalette } from "@roadraven/hud-core/types";
import { THEMES } from "./demo";

export const FOLLOW_APP = "follow-app";

// The app's user data dir (packages/desktop settings.ts getUserDataDir), where settings.json is.
function userDataDir(): string {
	const env = process.env;
	const home = env.HOME || env.USERPROFILE || homedir();
	if (process.platform === "win32")
		return join(
			env.LOCALAPPDATA || join(home, "AppData", "Local"),
			"RoadRaven",
		);
	if (process.platform === "darwin")
		return join(home, "Library", "Application Support", "RoadRaven");
	return join(env.XDG_CONFIG_HOME || join(home, ".config"), "RoadRaven");
}

const mtimeOf = (path: string) =>
	statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? -1;

function readPalette(path: string): HudPalette | undefined {
	try {
		return toPalette(JSON.parse(readFileSync(path, "utf8")) as ThemeFile);
	} catch {
		return undefined; // not this file: try the next one
	}
}

// Returns the palette to draw; the same object while nothing changed, so a caller can compare.
export function createThemeReader(
	choice: string,
	dir = userDataDir(),
): () => HudPalette {
	const settingsPath = join(dir, "settings.json");
	let settingsAt = Number.NaN;
	let appId: string | undefined;
	let seen = "";
	let palette = AMBER;

	// The app's theme id; while settings.json is mid-write (the app rewrites it in place) the last one.
	function appThemeId() {
		const at = mtimeOf(settingsPath);
		if (at === settingsAt) return appId;
		try {
			appId = String(
				JSON.parse(readFileSync(settingsPath, "utf8")).theme ?? "amber",
			);
			settingsAt = at;
		} catch {
			// keep the last id and read it again next time
		}
		return appId;
	}

	return () => {
		const wanted = choice === FOLLOW_APP ? appThemeId() : choice;
		if (!wanted) return palette;
		// The OS colour scheme is out of reach here, so `system` guesses dark (as the HUD does).
		const id = wanted === "system" ? "dark" : wanted;
		const appPath = join(dir, "themes", `${id}.json`);
		const key = `${id}@${mtimeOf(appPath)}`;
		if (key === seen) return palette;
		seen = key;
		palette =
			readPalette(appPath) ?? readPalette(join(THEMES, `${id}.json`)) ?? AMBER;
		return palette;
	};
}
