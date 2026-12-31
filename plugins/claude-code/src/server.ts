import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { stopHost } from "./embeddedHost";
import { detectInstallKind } from "./installKind";
import { readSentinel } from "./sentinel";
import {
	agentToolCallback,
	createNodeCallback,
	findNodesCallback,
	getRoadmapCallback,
	pathToolCallback,
	updateNodesCallback,
} from "./tools/agentToolCallback";
import {
	CheckNodeInputSchema,
	CreateNodeInputSchema,
	CreateRoadmapInputSchema,
	DeleteNodeInputSchema,
	FindNodesInputSchema,
	GetNodeInputSchema,
	MoveNodeInputSchema,
	OpenFileInputSchema,
	RenameNodeInputSchema,
	SaveFileAsInputSchema,
	UpdateNodeMetadataInputSchema,
	UpdateNodeNotesInputSchema,
	UpdateNodeStatusInputSchema,
	UpdateNodesInputSchema,
	UpdateNodeTypeInputSchema,
} from "./tools/schemas";
import { PACKAGE_VERSION } from "./version";
import { createWsClient } from "./wsClient";

const SOURCE_NAME = "claude-code";

const wsClient = createWsClient({
	source: SOURCE_NAME,
	version: PACKAGE_VERSION,
	install: detectInstallKind(
		process.env.ROADRAVEN_MCP_INSTALL,
		process.argv[1],
	),
});

const server = new McpServer({
	name: "roadraven-claude-code",
	version: PACKAGE_VERSION,
});

// -------- Phase 4 carry-forward --------

server.registerTool(
	"updateNodeStatus",
	{
		title: "Update RoadRaven node status",
		description:
			"Push a status update to a node: any status id of the roadmap, or a category name (open, active, waiting, done) for the roadmap's default status of that category. Any other value fails with invalid_status listing the roadmap's ids. A done status is refused with proof_required while a check that guards the node has not passed for the current commit (see checkNode). Requires the desktop app to be running and a roadmap loaded. Routes through the agent dispatcher so the change appears in the event-log drawer (Ctrl+Shift+L).",
		inputSchema: UpdateNodeStatusInputSchema,
	},
	agentToolCallback("updateNodeStatus", wsClient),
);

server.registerTool(
	"getEventApiStatus",
	{
		title: "Check RoadRaven Event API",
		description:
			'Returns the current Event API URL, PID, and startedAt — or an error if the app is not running. When RoadRaven runs in the browser instead of the desktop app, also mode "browser" and browserUrl, the address that shows the roadmap.',
		inputSchema: z.object({}),
	},
	async () => {
		const sentinel = await readSentinel();
		return {
			content: [{ type: "text", text: JSON.stringify(sentinel, null, 2) }],
		};
	},
);

// -------- Phase 6 read tools (PLUG-AGENT-READ-*) --------

server.registerTool(
	"getRoadmap",
	{
		title: "Get the loaded RoadRaven roadmap",
		description:
			"Return the full schema tree from the desktop app, with live-event statuses merged in, plus the current `revision` (pass it as expectedRevision on writes to detect stale reads). Long roadmaps can exceed the tool-result limit, so trim the answer: for a long roadmap or for polling, pass omitNotes: true and hideCompleted: true; to read one phase, pass rootId (that node's id) and depth. A stub is one line { id, title, status, type, childCount } standing in for a node whose children are left out; read those children with rootId set to the stub's id. Notes can also be fetched with getNode/findNodes. Requires the app to be running and a file to be loaded.",
		inputSchema: z.object({
			omitNotes: z
				.boolean()
				.optional()
				.describe("Leave out notes and the createdAt/updatedAt timestamps."),
			hideCompleted: z
				.boolean()
				.optional()
				.describe(
					"Show a node as a stub when it and everything under it is in a status of the done category. A done node with any open descendant stays in full.",
				),
			rootId: z
				.string()
				.min(1)
				.optional()
				.describe(
					"Answer only this node and its subtree; the answer adds rootId and ancestorIds (root-to-parent). An unknown id gives node_not_found.",
				),
			depth: z
				.number()
				.int()
				.min(0)
				.optional()
				.describe(
					"Levels of children to keep below the top nodes (the rootId node, else the top-level nodes); the next level comes back as stubs. 0 = the top nodes only, their children as stubs.",
				),
		}),
	},
	getRoadmapCallback(wsClient),
);

server.registerTool(
	"getNode",
	{
		title: "Get a single RoadRaven node",
		description:
			"Return a node by UUID, with its immediate parent ID, full ancestor chain (root-to-parent), and the current roadmap `revision`. Status reflects the live overlay if a recent event landed. `git` is the node's branch / pull request link { repo, branch, pr, head }, also when only legacy metadata keys (branch, pr, pr_url, head) hold it.",
		inputSchema: GetNodeInputSchema,
	},
	agentToolCallback("getNode", wsClient),
);

server.registerTool(
	"findNodes",
	{
		title: "Find RoadRaven nodes by structured filter",
		description:
			"Search nodes by AND-combined filter: titleContains (case-insensitive substring), status (one status, or a list of statuses to get e.g. all open work in one call), category (open, active, waiting or done: every status of the roadmap in it), type, metaKey + metaValue, parentId, branch (linked branch name) and hasPr (linked to a pull request or not; both need app 0.9.3 or newer). All fields optional. Set omitNotes for a short list without notes and timestamps. Returns matching nodes (without their children; use parentId or getNode for those) with their parent IDs; each node's `git` link is read as getNode reads it.",
		inputSchema: FindNodesInputSchema,
	},
	findNodesCallback(wsClient),
);

server.registerTool(
	"getStatusConfig",
	{
		title: "Get RoadRaven status configuration",
		description:
			"Return the loaded roadmap's statuses: each entry { id, label, color?, category }, category one of open, active, waiting, done. A roadmap without statusConfig answers the built-in four. Status inputs take any id listed here, or a category name for the first status of that category.",
		inputSchema: z.object({}),
	},
	agentToolCallback("getStatusConfig", wsClient),
);

server.registerTool(
	"getTypeConfig",
	{
		title: "Get RoadRaven type configuration",
		description:
			"Return the loaded roadmap's typeConfig array (the valid node-type IDs and their visual configuration).",
		inputSchema: z.object({}),
	},
	agentToolCallback("getTypeConfig", wsClient),
);

server.registerTool(
	"getOpenFile",
	{
		title: "Get the currently open RoadRaven file",
		description:
			"Return filePath (or null if untitled), isUntitled flag, document title, total nodeCount, appVersion and supportedTools (the tools the running app handles; both are missing on an app older than 0.9.3). Works even when no file is loaded — returns null filePath and isUntitled=false.",
		inputSchema: z.object({}),
	},
	agentToolCallback("getOpenFile", wsClient),
);

// -------- Phase 6 create tools (PLUG-AGENT-CREATE-*) --------

server.registerTool(
	"createNode",
	{
		title: "Create a new RoadRaven node",
		description:
			"Add a child node under parentId with the given title. Optional: id (UUID or slug — supply it when recovering/recreating a node so its identity stays stable and history/metadata continuity survives file churn; duplicate_id if it already exists), type, status (any status id of the roadmap, or a category name; defaults to the roadmap's first open status), notes (markdown), metadata, git (branch / pull request link { repo, branch, pr, head }; an invalid value fails with invalid_git naming field and value; needs app 0.9.3 or newer), check (what must hold before the node may be done; run it with checkNode). Returns the new node's id. Requires a loaded roadmap.",
		inputSchema: CreateNodeInputSchema,
	},
	createNodeCallback(wsClient),
);

server.registerTool(
	"createRoadmap",
	{
		title: "Create a new RoadRaven roadmap",
		description:
			"Initialize an in-memory untitled schema (mirrors File > New). Optional: title, statusConfig, typeConfig. Without statusConfig the roadmap gets the default statuses not-started, building, review, blocked, completed; in a statusConfig, an id other than the built-in four needs a category (open, active, waiting, done). The agent must call saveFileAs to persist the new roadmap to disk.",
		inputSchema: CreateRoadmapInputSchema,
	},
	agentToolCallback("createRoadmap", wsClient),
);

// -------- Phase 6 update tools (PLUG-AGENT-UPDATE-*) --------

server.registerTool(
	"renameNode",
	{
		title: "Rename a RoadRaven node",
		description: "Change a node's title.",
		inputSchema: RenameNodeInputSchema,
	},
	agentToolCallback("renameNode", wsClient),
);

server.registerTool(
	"updateNodeType",
	{
		title: "Update a RoadRaven node's type",
		description:
			"Change a node's type string. Use getTypeConfig to discover valid types.",
		inputSchema: UpdateNodeTypeInputSchema,
	},
	agentToolCallback("updateNodeType", wsClient),
);

server.registerTool(
	"updateNodeNotes",
	{
		title: "Update a RoadRaven node's notes",
		description:
			'Set a node\'s notes string (markdown). mode "replace" (default) overwrites the entire notes field — pass an empty string to clear. mode "append" adds a blank line then your text after the existing notes; recommended for agent progress lines.',
		inputSchema: UpdateNodeNotesInputSchema,
	},
	agentToolCallback("updateNodeNotes", wsClient),
);

server.registerTool(
	"updateNodeMetadata",
	{
		title: "Patch a RoadRaven node's metadata (shallow merge)",
		description:
			"Shallow-PATCH a node's metadata. Each key in `patch` overwrites the same key in node.metadata; null value deletes that key. Unlisted keys are preserved. Returns the final metadata object.",
		inputSchema: UpdateNodeMetadataInputSchema,
	},
	agentToolCallback("updateNodeMetadata", wsClient),
);

server.registerTool(
	"updateNodes",
	{
		title: "Batch-update RoadRaven nodes atomically",
		description:
			'Apply up to 100 node updates (status, notes, metadata patch, git link patch) in ONE atomic call — the roadmap revision advances at most once for the whole batch (not at all when nothing changed; once more when it starts work under a check) and the response returns the final `revision` so you can chain further writes without re-reading, plus `results`: per item { nodeId, changed } with the changed field names (status, notes, git.<key>, metadata.<key>) or "unchanged". notesMode "append" adds to the notes instead of replacing them, so one item can carry a whole transition: status, metadata and a progress line. git sets the node\'s branch / pull request link { repo, branch, pr, head } (null value deletes that key, git: null removes the link); on a node without git, whose link is read from the legacy metadata keys branch, pr, pr_url, head, the same write removes only the keys whose values went into that link. check gives a node its check; once work on the node has started only the human can change it (check_locked). A done status needs every check that guards the node to have passed (proof_required; see checkNode). All-or-nothing: every item is validated first (node exists, status is any status id of the roadmap or a category name, git values: invalid_git); any failure returns batch_validation_failed with per-item {index, nodeId, code, field, value} and NOTHING is applied. Ideal for replaying a set of changes after stale_write: call getRoadmap once, rebuild all updates against the fresh tree, and resend the whole batch with expectedRevision.',
		inputSchema: UpdateNodesInputSchema,
	},
	updateNodesCallback(wsClient),
);

server.registerTool(
	"moveNode",
	{
		title: "Move a RoadRaven node to a new parent",
		description:
			"Re-parent a node to newParentId at optional position (0 = first child; omit = last child). Blocks cycles (cannot move into own subtree) and cross-$ref-boundary moves.",
		inputSchema: MoveNodeInputSchema,
	},
	agentToolCallback("moveNode", wsClient),
);

server.registerTool(
	"checkNode",
	{
		title: "Run a RoadRaven node's check",
		description:
			"Run what guards a node before you set it done: its own check, else its nearest ancestor's, and every check below it. Commit the work first: the check runs on the current commit in a clean working tree, in the worktree that has the node's git.branch checked out, if any. Answers mayBeDone and, per check, its state: passed, failed (with exit code, output and reason), stale (passed before the last change), running (call again to wait), needs-approval (the human has to press Allow in RoadRaven), unavailable (with the reason). The app refuses any move to a done status with proof_required while a check has not passed, so a passing answer here is the only way there. A check that failed is not run again at the same commit unless again is true. When it failed because a protected file changed (changedFiles), the orchestrator of the plan decides and answers with correction.",
		inputSchema: CheckNodeInputSchema,
	},
	agentToolCallback("checkNode", wsClient),
);

// -------- Phase 6 delete tool (PLUG-AGENT-DELETE-*) --------

server.registerTool(
	"deleteNode",
	{
		title: "Delete a RoadRaven node",
		description:
			"Delete a node. Leaf nodes delete immediately; non-leaf nodes require cascade:true (returns cascade_required with childCount otherwise). Cannot delete the last remaining root.",
		inputSchema: DeleteNodeInputSchema,
	},
	agentToolCallback("deleteNode", wsClient),
);

// -------- Phase 6 file-lifecycle tools (PLUG-AGENT-FILE-*) --------

server.registerTool(
	"saveFile",
	{
		title: "Save the currently open RoadRaven file",
		description:
			"Force-flush the autosave debouncer immediately. Returns ok or save_error. For untitled schemas, call saveFileAs first.",
		inputSchema: z.object({}),
	},
	agentToolCallback("saveFile", wsClient),
);

server.registerTool(
	"saveFileAs",
	{
		title: "Save the RoadRaven roadmap to a new path",
		description:
			"Save the loaded roadmap to a new file path. Path must satisfy the same allowlist as user actions (within the loaded directory, or previously user-picked).",
		inputSchema: SaveFileAsInputSchema,
	},
	pathToolCallback("saveFileAs", wsClient),
);

server.registerTool(
	"openFile",
	{
		title: "Open a RoadRaven file by path",
		description:
			"Flush any pending autosave, then load a roadmap file by path. Path must satisfy the path-allowlist (same as user actions). The agent may need to ask the user to open the target directory first.",
		inputSchema: OpenFileInputSchema,
	},
	pathToolCallback("openFile", wsClient),
);

// -------- Viewport tools (Storytelling-Video Prereq 2) --------

server.registerTool(
	"cameraFitView",
	{
		title: "Fit the entire RoadRaven tree into the viewport",
		description:
			"Compute a zoom + pan that fits all nodes into the viewport with margin. No-op when no roadmap is loaded. Used by automated demos / recordings to pull-back the camera; safe for live agent use too.",
		inputSchema: z.object({}),
	},
	agentToolCallback("cameraFitView", wsClient),
);

server.registerTool(
	"revealNode",
	{
		title: "Show a node in RoadRaven",
		description:
			"Select a node, centre the camera on it, open its side panel and bring the RoadRaven window to the front. Where the window manager refuses to raise the window, the node is still selected. Use it to show the human the node you are on.",
		inputSchema: GetNodeInputSchema,
	},
	agentToolCallback("revealNode", wsClient),
);

// -------- Shutdown + transport (Phase 4 carry-forward, unchanged) --------

const shutdown = async () => {
	await wsClient.close();
	// Browser mode: stop the host this process may be running (embeddedHost.ts).
	await stopHost();
	process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
// The MCP client is gone. Without this the process lives on, and in browser
// mode it would later take over as a host that no agent talks to.
process.stdin.on("close", shutdown);

const transport = new StdioServerTransport();
await server.connect(transport);
