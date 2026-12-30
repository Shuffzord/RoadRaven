// Node twin of src/bun/platform/window.ts for the browser-mode host (see
// ./dialogs.ts for how it is wired in). The host has no window: the "main
// window" the shared modules receive is the stand-in built in ../index.ts.
// Only the functions the host bundle reaches exist; importing another one
// fails the host build instead of loading Electrobun.

export function setMainWindowTitle(_win: unknown, _title: string): void {
	// A browser tab names itself (document.title); the host has no title bar.
}

/** revealNode's "bring the window to the front": the stand-in decides how. */
export function activateMainWindow(win: { activate(): void }): void {
	win.activate();
}
