// The one rule for a link the app opens outside itself, used by the desktop
// main process (packages/desktop/src/bun/rpc/windowRpc.ts) and by a browser
// tab (packages/desktop/src/mainview/browser/electroviewWs.ts).

/**
 * True for an https:// URL. Nothing else is handed to the OS or opened in a
 * new tab: a file: or javascript: URL must never get that far.
 */
export function isOpenableExternalUrl(url: string): boolean {
	return url.startsWith("https://");
}
