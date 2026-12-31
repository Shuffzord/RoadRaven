// Entry of the web build (browser mode): the RoadRaven renderer in an
// ordinary browser tab, mirroring the document a RoadRaven host holds
// (`npx @roadraven/mcp` with no desktop app running).
//
// Order matters. The app must not render before the tab holds the host's
// document: on an empty store useReopenLastFile would ask the host to open
// the most recent file over the one it already has.
//   key → socket → browser.hello → snapshot into the stores → the app
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { BrowserHostRequests } from "../../../../../shared/browserProtocol";
import { resolveTheme } from "../../../../../shared/themeSchema";
import { useBrowserModeStore } from "../store/browserModeStore";
import { EVENT_LOG_ROW_CAP, useEventLogStore } from "../store/eventLogStore";
import { applyTheme } from "../theme/applyTheme";
import { DEFAULT_THEME_ID, themeForId } from "../themes";
import { askConfirm, ConfirmDialog } from "./ConfirmDialog";
import { ConnectionBanner } from "./ConnectionBanner";
import { createDocSync } from "./docSync";
import { setDocumentGate } from "./electroviewWs";
import { hostLink } from "./hostLink";
import { NoTokenPage } from "./NoTokenPage";
import { type ListDir, PathDialog } from "./PathDialog";
import { pickPath, usePathDialogStore } from "./pathDialogStore";
import { ReplaceDialog } from "./ReplaceDialog";
import { appLinkFor, watchHostStop } from "./stopNotice";
import { rpcUrl, takeToken } from "./token";
import { retryHeldViewCommand, runViewCommand } from "./viewCommands";
import "./browser.css";

type Hello = BrowserHostRequests["browser.hello"]["response"];

// Same first paint as ../main.tsx: the stylesheet carries no token values.
applyTheme(resolveTheme(themeForId(DEFAULT_THEME_ID)), DEFAULT_THEME_ID);
// The app paints its own background once it renders; until then the page
// would be white behind the connection line.
document.body.style.background = "var(--rv-bg-base)";

function element(id: string): HTMLElement {
	const el = document.getElementById(id);
	if (!el) throw new Error(`Element #${id} not found in document`);
	return el;
}

async function boot(token: string): Promise<void> {
	const link = hostLink();
	const sync = createDocSync(link);
	setDocumentGate(sync.gate);
	sync.onApplied(retryHeldViewCommand);
	link.onMessage("browser.snapshot", sync.applySnapshot);
	link.onMessage("browser.view", runViewCommand);
	link.onRequest("browser.pickPath", pickPath);
	link.onRequest("browser.confirm", askConfirm);
	// Runs on every new socket, so a reconnect takes the host's state again.
	link.setHandshake(async (send) => {
		const hello = (await send("browser.hello", {})) as Hello;
		usePathDialogStore.setState({
			places: {
				homeDir: hello.homeDir,
				workspaceDir: hello.workspaceDir,
				pathSeparator: hello.pathSeparator,
			},
		});
		// "Get the app" in the File menu and in the stop message.
		useBrowserModeStore.setState({ appLink: appLinkFor(hello.platform) });
		sync.applyHello(hello.snapshot);
		// The host's whole log. Replaced, not appended: a reconnect must not
		// show every row twice.
		useEventLogStore.setState({
			rows: hello.events.slice(-EVENT_LOG_ROW_CAP),
		});
	});
	sync.start();
	watchHostStop(link);

	// Beside the app, not inside it: App.tsx is the desktop's, unchanged.
	const listDir: ListDir = (path) =>
		link.request("browser.listDir", { path }) as ReturnType<ListDir>;
	createRoot(element("browser-chrome")).render(
		<StrictMode>
			<ConnectionBanner />
			<PathDialog listDir={listDir} />
			<ReplaceDialog />
			<ConfirmDialog />
		</StrictMode>,
	);

	link.connect(rpcUrl(window.location.href, token));
	await link.whenOpen();
	// The desktop renderer's own entry: theme, logging, <App />.
	await import("../main");
}

const token = takeToken();
if (token) {
	await boot(token);
} else {
	createRoot(element("root")).render(
		<StrictMode>
			<NoTokenPage />
		</StrictMode>,
	);
}
