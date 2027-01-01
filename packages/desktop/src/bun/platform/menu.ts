// Platform seam — see window.ts for the allow-listed-import rationale.
import { ApplicationMenu } from "electrobun/bun";

/**
 * The macOS menu bar. macOS delivers Cmd+C/V/X/A in text fields and Cmd+Q
 * only through menu items, so without this menu they do nothing. Windows and
 * Linux have no menu bar here: the renderer's File menu covers them.
 *
 * - Quit is the `close` role on purpose: closing the only window runs the
 *   close guard (unsaved work) and then ends the app. The `quit` role would
 *   skip the question.
 * - No Undo/Redo items: Cmd+Z is the roadmap's own undo (useKeyboardRouter).
 */
export function setMacMenu(): void {
	if (process.platform !== "darwin") return;
	ApplicationMenu.setApplicationMenu([
		{
			label: "RoadRaven",
			submenu: [
				{ role: "about" },
				{ type: "separator" },
				{ role: "hide", accelerator: "Cmd+H" },
				{ role: "hideOthers", accelerator: "Cmd+Alt+H" },
				{ role: "showAll" },
				{ type: "separator" },
				{ label: "Quit RoadRaven", role: "close", accelerator: "Cmd+Q" },
			],
		},
		{
			label: "Edit",
			submenu: [
				{ role: "cut", accelerator: "Cmd+X" },
				{ role: "copy", accelerator: "Cmd+C" },
				{ role: "paste", accelerator: "Cmd+V" },
				{ role: "selectAll", accelerator: "Cmd+A" },
			],
		},
		{
			label: "Window",
			submenu: [
				{ role: "minimize", accelerator: "Cmd+M" },
				{ role: "zoom" },
				{ role: "close", accelerator: "Cmd+W" },
			],
		},
	]);
}
