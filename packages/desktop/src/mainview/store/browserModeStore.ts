// What the renderer shows only when it runs in a browser tab against a
// RoadRaven host (browser mode, src/mainview/browser). The desktop app never
// writes this store, so everything here stays off there.

import { create } from "zustand";

interface BrowserModeState {
	/** Where to get the desktop app, when there is one to offer: browser mode
	 *  sets it after its first hello, except on macOS, which has no desktop
	 *  app yet. Null hides every mention of the app. */
	appLink: string | null;
}

export const useBrowserModeStore = create<BrowserModeState>(() => ({
	appLink: null,
}));
