// Shared MCP registerTool callback. The 17 net-new tools in server.ts (Plan 06-05) call
// agentToolCallback(method, wsClient) instead of duplicating the try/catch/sentinel/format
// boilerplate from the existing updateNodeStatus tool. Anti-sprawl: testing this helper ONCE
// (test 5 in agent-contracts.test.ts) covers the delegation path for all 17 callers.
//
// Result shape (RESEARCH §9 — same as the existing updateNodeStatus tool):
//   success                                    → { content: [{ type: "text", text: JSON.stringify(shape(result)) }] }
//   error WITH structured code+message (+hint) → { content: [Error (<code>): <msg> <hint>], isError: true }
//   error WITHOUT a code (transport failure)   → consult sentinel:
//                                                  app down → "Error (app_not_running): RoadRaven is not running…"
//                                                  app up   → falls through to internal_error formatting
//
// The sentinel branch only fires when the error has NO code field, i.e., the WS transport
// itself failed (disconnect, timeout) before reaching the structured Bun handler. Errors
// rejected through wsClient.request's `pending` map carry the structured code/hint already
// (see plugins/claude-code/src/wsClient.ts Plan 06-02), so they take the formatting path.
import { resolve } from "node:path";
import { APP_NOT_RUNNING_MESSAGE, readSentinel } from "../sentinel";
import { PACKAGE_VERSION } from "../version";
import type { AgentErrorCode } from "./errors";
import { type RoadmapResult, shapeRoadmap } from "./shapeTree";

// Typed against AGENT_ERROR_CODES, so a renamed or removed code fails tsc.
const APP_NOT_RUNNING: AgentErrorCode = "app_not_running";

// Non-generic on purpose — agentToolCallback never narrows the result type
// (it serializes whatever comes back through JSON.stringify), and the looser
// signature lets test stubs pass without restating the generic.
type WsClientLike = {
	request(method: string, params: Record<string, unknown>): Promise<unknown>;
};

type McpResult = {
	content: Array<{ type: "text"; text: string }>;
	isError?: boolean;
};

// Structured-error formatter (RESEARCH §9): `Error (<code>): <msg> <hint>`,
// plus — v0.7 Phase 2 — a rendered `data` line (e.g. stale_write's
// { currentRevision }, batch_validation_failed's { failures }) so the agent
// can recover without a re-read. Best-effort: a non-serializable payload just
// drops the Data suffix.
function formatStructuredError(e: {
	code: string;
	hint?: string;
	message?: string;
	data?: unknown;
}): McpResult {
	const message = e.message ?? "Unknown error";
	const hint = e.hint ? ` ${e.hint}` : "";
	let data = "";
	if (e.data !== undefined) {
		try {
			data = `\nData: ${JSON.stringify(e.data)}`;
		} catch {
			// non-serializable data — omit
		}
	}
	return {
		content: [
			{ type: "text", text: `Error (${e.code}): ${message}${hint}${data}` },
		],
		isError: true,
	};
}

// Claude Code refuses a tool result over its token limit with an opaque notice,
// so the server refuses first with a hint (v0.9.2 D-2). 40,000 chars sits under the
// 55,326-char answer Claude Code refused; a raised MAX_MCP_OUTPUT_TOKENS scales it
// at 1.6 chars per token (40,000 / 25,000).
const DEFAULT_LIMIT = 40_000;
const CHARS_PER_TOKEN = 1.6;

function resultLimit(env: Record<string, string | undefined>): number {
	const tokens = Number(env.MAX_MCP_OUTPUT_TOKENS);
	return Number.isInteger(tokens) && tokens > 0
		? Math.floor(tokens * CHARS_PER_TOKEN)
		: DEFAULT_LIMIT;
}

// Only the read tools are guarded; a write's success answer always passes.
const TOO_LARGE_HINTS: Record<
	string,
	(args: Record<string, unknown>) => string
> = {
	getRoadmap: () =>
		"Pass omitNotes: true and hideCompleted: true, or read one branch with rootId and depth.",
	findNodes: () =>
		"Narrow the filter (status list, type, parentId) or pass omitNotes: true.",
	getNode: ({ nodeId }) =>
		`Read its subtree a level at a time with getRoadmap({ rootId: "${typeof nodeId === "string" ? nodeId : "<nodeId>"}", depth: 1, omitNotes: true }).`,
};

// JSON.stringify(undefined) is undefined at runtime; that passes through as before.
function tooLarge(
	method: string,
	args: Record<string, unknown>,
	text: string | undefined,
	limit: number,
): McpResult | undefined {
	const hint = TOO_LARGE_HINTS[method]?.(args);
	if (!hint || typeof text !== "string" || text.length <= limit) return;
	const n = (v: number) => v.toLocaleString("en-US");
	return formatStructuredError({
		code: "result_too_large" satisfies AgentErrorCode,
		message: `The answer is ${n(text.length)} characters, over the ${n(limit)}-character limit for one tool result.`,
		hint,
	});
}

// The first app release with each tool added after v0.5.0, the first release.
const MIN_APP_VERSION: Record<string, string> = {
	updateNodes: "0.8.0",
	revealNode: "0.9.0",
	checkNode: "0.9.6",
};
// The first app release that names its version in getOpenFile and that knows
// updateNodes' notesMode. An older app cannot say how old it is.
const SELF_DESCRIBING_SINCE = "0.9.3";

type OpenFile = { appVersion?: string; supportedTools?: string[] } | undefined;

const readOpenFile = (wsClient: WsClientLike) =>
	wsClient.request("getOpenFile", {}) as Promise<OpenFile>;

async function readAppVersion(
	wsClient: WsClientLike,
): Promise<string | undefined> {
	return (await readOpenFile(wsClient))?.appVersion;
}

function versionMismatch(
	what: string,
	min: string,
	appVersion: string | undefined,
	hint: string,
) {
	const app = appVersion ?? `older than ${SELF_DESCRIBING_SINCE}`;
	const message = `${what} needs app >= ${min}; app is ${app}, plugin is ${PACKAGE_VERSION}.`;
	return Object.assign(new Error(message), {
		code: "version_mismatch" satisfies AgentErrorCode,
		hint,
	});
}

type RequestError = {
	code?: string;
	hint?: string;
	message?: string;
	data?: unknown;
};

// An app's unknown_tool as a version_mismatch. It stays unknown_tool when no
// minimum is known for the tool or the app does not answer.
async function explainUnknownTool(
	method: string,
	wsClient: WsClientLike,
	e: RequestError,
): Promise<RequestError> {
	const min = MIN_APP_VERSION[method];
	if (e.code !== "unknown_tool" || !min) return e;
	try {
		const appVersion = await readAppVersion(wsClient);
		return versionMismatch(
			method,
			min,
			appVersion,
			"Update the RoadRaven app.",
		);
	} catch {
		return e;
	}
}

// `shape` reshapes a successful result before it is serialised (compact JSON,
// to keep tool results small); errors never reach it. The size guard runs on
// the serialised, shaped text.
/**
 * agentToolCallback for the tools that take a file path (openFile,
 * saveFileAs). A relative path means "in my project", so it is resolved here,
 * against this server's working directory: the RoadRaven it reaches may have
 * been started by another agent session in another project, and would
 * otherwise read the path against that one.
 */
export function pathToolCallback(
	method: string,
	wsClient: WsClientLike,
	cwd: () => string = () => process.cwd(),
): (args: Record<string, unknown> | undefined) => Promise<McpResult> {
	const send = agentToolCallback(method, wsClient);
	return (args) =>
		send(
			typeof args?.path === "string"
				? { ...args, path: resolve(cwd(), args.path) }
				: args,
		);
}

export function agentToolCallback(
	method: string,
	wsClient: WsClientLike,
	shape: (result: unknown) => unknown = (r) => r,
	env: Record<string, string | undefined> = process.env,
): (args: Record<string, unknown> | undefined) => Promise<McpResult> {
	return async (args) => {
		try {
			const result = await wsClient.request(method, args ?? {});
			const text = JSON.stringify(shape(result));
			return (
				tooLarge(method, args ?? {}, text, resultLimit(env)) ?? {
					content: [{ type: "text", text }],
				}
			);
		} catch (err: unknown) {
			const e = await explainUnknownTool(method, wsClient, err as RequestError);

			// Structured-error path: error came from the Bun handler with a known code
			// from AGENT_ERROR_CODES — format per RESEARCH §9 and return.
			if (typeof e.code === "string" && e.code.length > 0) {
				return formatStructuredError({
					code: e.code,
					message: e.message,
					hint: e.hint,
					data: e.data,
				});
			}

			// Transport-failure path: no code → distinguish app-not-running from
			// app-up-but-WS-blip via the sentinel.
			const sentinel = await readSentinel();
			if (!sentinel.ok) {
				return formatStructuredError({
					code: APP_NOT_RUNNING,
					message: APP_NOT_RUNNING_MESSAGE,
				});
			}
			const message = e.message ?? "Unknown error";
			return {
				content: [{ type: "text", text: `Error (internal_error): ${message}` }],
				isError: true,
			};
		}
	};
}

// What a call uses that an app older than 0.9.3 drops without a word, and how
// to do without it; undefined when the call uses none of it.
type NewOption = (
	params: Record<string, unknown>,
) => { option: string; without: string } | undefined;

// A call that uses an option added in 0.9.3 is sent only to an app that names
// its version: an older app drops the unknown key and does something else than
// asked. The number itself is not compared, as a dev build may still carry the
// previous one. `forward` sends the call (wsClient unless given).
function sentToAppThatKnows(
	wsClient: WsClientLike,
	uses: NewOption,
	forward: WsClientLike = wsClient,
): WsClientLike {
	return {
		async request(method, params) {
			const used = uses(params);
			if (used && (await readAppVersion(wsClient)) === undefined) {
				throw versionMismatch(
					`${method} with ${used.option}`,
					SELF_DESCRIBING_SINCE,
					undefined,
					`Nothing was sent. Update the RoadRaven app, or ${used.without}.`,
				);
			}
			return forward.request(method, params);
		},
	};
}

// An app from before node checks would drop `check` without a word, and the
// node could then be set done without proof. Such an app has no checkNode.
function sentToAppWithChecks(wsClient: WsClientLike): WsClientLike {
	return {
		async request(method, params) {
			const items = [params, ...((params.updates ?? []) as unknown[])];
			if (items.some((i) => (i as { check?: unknown }).check !== undefined)) {
				const open = await readOpenFile(wsClient);
				if (!open?.supportedTools?.includes("checkNode"))
					throw Object.assign(
						new Error("The running RoadRaven app does not know node checks."),
						{
							code: "version_mismatch" satisfies AgentErrorCode,
							hint: "Nothing was sent. Update the RoadRaven app, or leave check out.",
						},
					);
			}
			return wsClient.request(method, params);
		},
	};
}

// updateNodes: an app from before notesMode would REPLACE the notes an agent
// meant to append to; one from before `git` would drop the link.
export function updateNodesCallback(wsClient: WsClientLike) {
	return agentToolCallback(
		"updateNodes",
		sentToAppThatKnows(
			wsClient,
			(params) => {
				const updates = params.updates as
					| { notesMode?: string; git?: unknown }[]
					| undefined;
				if (updates?.some((u) => u.notesMode === "append")) {
					return {
						option: 'notesMode "append"',
						without: "leave the notes out of the batch",
					};
				}
				if (updates?.some((u) => u.git !== undefined)) {
					return { option: "git", without: "leave git out of the batch" };
				}
				return undefined;
			},
			sentToAppWithChecks(wsClient),
		),
	);
}

// createNode: an app from before `git` would create the node without its link.
export function createNodeCallback(wsClient: WsClientLike) {
	return agentToolCallback(
		"createNode",
		sentToAppThatKnows(
			wsClient,
			(params) =>
				params.git === undefined
					? undefined
					: { option: "git", without: "leave git out" },
			sentToAppWithChecks(wsClient),
		),
	);
}

type NoteNode = {
	notes?: unknown;
	createdAt?: unknown;
	updatedAt?: unknown;
	children?: NoteNode[];
};

function stripNotes(nodes: NoteNode[]): void {
	for (const n of nodes) {
		delete n.notes;
		delete n.createdAt;
		delete n.updatedAt;
		if (Array.isArray(n.children)) stripNotes(n.children);
	}
}

// getRoadmap with optional `rootId`, `depth`, `hideCompleted` and `omitNotes`,
// applied in that order. All are consumed here: the app is always asked with no
// arguments (v0.9.2 D-1), so the options work with any app version.
// Errors and non-object results pass through untouched.
export function getRoadmapCallback(wsClient: WsClientLike) {
	return (args: Record<string, unknown> | undefined) => {
		const { omitNotes, hideCompleted, rootId, depth } = args ?? {};
		const opts = {
			rootId: typeof rootId === "string" ? rootId : undefined,
			depth: typeof depth === "number" ? depth : undefined,
			hideCompleted: hideCompleted === true,
		};
		return agentToolCallback("getRoadmap", wsClient, (r) => {
			const res = r as RoadmapResult | undefined;
			if (!Array.isArray(res?.schema?.nodes)) return r;
			const out = shapeRoadmap(res, opts);
			if (omitNotes === true) stripNotes(out.schema.nodes as NoteNode[]);
			return out;
		})({});
	};
}

type FoundNode = {
	node: NoteNode & { status?: unknown };
	[key: string]: unknown;
};

// A `status` list is sent as one app call per status (a string, which every app
// version takes: v0.9.2 D-1) and the parts are joined in list order. A part
// that is not `{ nodes: [...] }` makes the first part come back as is.
function perStatusClient(
	wsClient: WsClientLike,
	statuses: unknown[],
): WsClientLike {
	return {
		async request(method, params) {
			const parts = await Promise.all(
				statuses.map((s) => wsClient.request(method, { ...params, status: s })),
			);
			const lists = parts.map((p) => (p as { nodes?: unknown }).nodes);
			if (parts.length === 0) return { nodes: [] };
			if (!lists.every(Array.isArray)) return parts[0];
			return { ...(parts[0] as object), nodes: lists.flat() };
		},
	};
}

// findNodes: an app from before `branch` / `hasPr` / `category` would ignore
// the filter and answer every node.
const newFilterUsed: NewOption = (params) => {
	const option = ["branch", "hasPr"].find((key) => params[key] !== undefined);
	if (option)
		return { option, without: 'filter with metaKey "branch" instead' };
	return params.category === undefined
		? undefined
		: {
				option: "category",
				without: "filter by status ids instead (getStatusConfig lists them)",
			};
};

// findNodes: each match comes back without its subtree, so a status query that
// matches the root cannot return the whole tree. Notes, metadata and parentId stay
// unless `omitNotes` is set. `omitNotes` is applied here, so it works with any app
// version.
export function findNodesCallback(wsClient: WsClientLike) {
	return (args: Record<string, unknown> | undefined) => {
		const { status, omitNotes, ...forwarded } = args ?? {};
		const statuses = Array.isArray(status) ? (status as unknown[]) : undefined;
		if (!statuses && status !== undefined) forwarded.status = status;
		const client = sentToAppThatKnows(
			wsClient,
			newFilterUsed,
			statuses ? perStatusClient(wsClient, statuses) : wsClient,
		);
		return agentToolCallback("findNodes", client, (r) => {
			const res = r as { nodes?: FoundNode[] } | undefined;
			if (!Array.isArray(res?.nodes)) return r;
			return {
				...res,
				nodes: res.nodes.map(({ node: { children: _, ...node }, ...m }) => {
					if (omitNotes === true) stripNotes([node]);
					return { ...m, node };
				}),
			};
		})(forwarded);
	};
}
