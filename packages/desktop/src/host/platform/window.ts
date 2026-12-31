// Node twin of src/bun/platform/window.ts for the browser-mode host (see
// ./dialogs.ts for how it is wired in). The host has no window: the "main
// window" the shared modules receive is the stand-in built in ../index.ts.
// Only the functions the host bundle reaches exist; importing another one
// fails the host build instead of loading Electrobun.

// Types only: the module itself loads Electrobun.
import type * as Desktop from "../../bun/platform/window";

/** The stand-in has no title bar; it decides what a title means. */
export function setMainWindowTitle(
	win: { setTitle(title: string): void },
	title: string,
): void {
	win.setTitle(title);
}

/** revealNode's "bring the window to the front": the stand-in decides how. */
export function activateMainWindow(win: { activate(): void }): void {
	win.activate();
}

// Checked against the module this file replaces (see ./dialogs.ts), except
// for what only the desktop app's composition root (src/bun/index.ts) calls
// to create and close its window. An export added to that module has to be
// given a twin here or be named in this list.
({ setMainWindowTitle, activateMainWindow }) satisfies Omit<
	typeof Desktop,
	"defineMainRpc" | "createMainWindow" | "onWillClose" | "closeMainWindow"
>;
