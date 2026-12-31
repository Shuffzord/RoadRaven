// What the browser-mode host (packages/desktop/src/host, built into
// plugins/claude-code/dist/host.js) takes and hands back, and the sentinel
// file through which an MCP server finds whoever serves the Event API. The
// MCP server loads the host at run time and cannot import the app's sources,
// so the shapes both sides rely on live here: types only, nothing to bundle.

/**
 * The sentinel, event-api.json in the user-data directory. The desktop app
 * and the browser-mode host write it; the MCP server reads it
 * (plugins/claude-code/src/sentinel.ts).
 */
export interface Sentinel {
	port: number;
	url: string; // e.g. "ws://127.0.0.1:47921"
	startedAt: string; // ISO 8601
	pid: number;
	// Written only by the browser-mode host, which an MCP server started: the
	// server is that embedded host, and `browserUrl` is the page a browser
	// opens. The desktop app writes neither.
	mode?: "browser";
	browserUrl?: string;
}

export interface HostOptions {
	/** Absolute path of the built web app (dist/web, index.html at its root). */
	webDir: string;
	/**
	 * The project directory: agents may open and save roadmaps inside it
	 * without a person opening a file first. Null = no such directory.
	 */
	workspaceDir: string | null;
	/** Version of the package that embeds the host; producers are checked against it. */
	version: string;
	/**
	 * True: the host opens the default browser itself — once it is listening,
	 * and when an agent's revealNode finds no tab connected. False (default):
	 * it never does; the embedder calls `openBrowser()` on the handle.
	 */
	openBrowser?: boolean;
	/**
	 * True: the host opens the default browser on the first tool call an
	 * agent makes, from whichever MCP server process, when no tab is connected
	 * by then (a tab left open earlier gets a few seconds to reconnect first).
	 * Once per host. The embedder passes false where no browser may be opened
	 * (ROADRAVEN_NO_OPEN, CI, no display).
	 */
	openBrowserOnFirstTool?: boolean;
	/**
	 * Port to listen on. Omitted: ROADRAVEN_EVENT_PORT, then settings.json's
	 * eventApi.port, then 47921 — the desktop app's precedence.
	 */
	port?: number;
	/**
	 * True: `port` (or the port from the environment / settings) is the only
	 * one tried. False: the next nine are tried when it is taken. Omitted:
	 * true exactly when the port came from the environment or settings.
	 */
	userSpecifiedPort?: boolean;
	/**
	 * A roadmap to open at start when neither ROADRAVEN_FILE nor a last used
	 * one names another: the view of the folder's plan files.
	 */
	bootFile?: string;
	/**
	 * Receives the host's warnings and errors, one line each. Defaults to
	 * stderr. The host never writes to stdout.
	 */
	log?: (line: string) => void;
}

export interface HostHandle {
	port: number;
	/** `http://127.0.0.1:<port>/` */
	url: string;
	/** `url` + `?t=<token>`: the address a browser opens. */
	browserUrl: string;
	/** Stops serving, writes pending edits, removes the sentinel. */
	stop(): Promise<void>;
	/** Opens `browserUrl` in the default browser. */
	openBrowser(): void;
	/** Browser tabs connected right now. */
	tabCount(): number;
}
