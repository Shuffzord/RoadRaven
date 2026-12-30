// What the browser-mode host (packages/desktop/src/host, built into
// plugins/claude-code/dist/host.js) takes and hands back. The MCP server
// loads that file at run time and cannot import the host's sources, so the
// shape both sides rely on lives here: types only, nothing to bundle.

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
