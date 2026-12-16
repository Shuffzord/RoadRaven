import { Electroview } from "electrobun/view";
import type { RoadmapNode } from "../../../../packages/core/src/schema";
import {
	defaultStatusFor,
	isDeclaredStatus,
	STATUS_CATEGORIES,
	statusListOf,
} from "../../../../packages/core/src/statusCategory";
import type { RoadmapRPCType } from "../../../../shared/types";
import { useRoadmapStore } from "./store/roadmapStore";

const themesChangedListeners = new Set<() => void>();

/**
 * Subscribes to Bun's pushThemesChanged (files in <userData>/themes changed,
 * v0.8.3 Phase 4). Returns the unsubscribe.
 */
export function onThemesChanged(listener: () => void): () => void {
	themesChangedListeners.add(listener);
	return () => {
		themesChangedListeners.delete(listener);
	};
}

const rpc = Electroview.defineRPC<RoadmapRPCType>({
	maxRequestTime: 120_000, // 2 min — native file dialogs block until user picks a file
	handlers: {
		requests: {
			// Phase 6 PLUG-AGENT-* — Bun forwards inbound type:'request' frames here
			// (Plan 06-03 agentRequestHandler → mainWindow.webview.rpc.request.agentRequest).
			// Renderer dispatcher (Plan 06-04) routes to roadmapStore actions and emits
			// drawer audit events for every mutating tool (D-09).
			agentRequest: async ({ tool, args }) => {
				const { handleAgentRequest } = await import("./rpc/agentRpcHandler");
				return handleAgentRequest(tool, args);
			},
			// v0.8.2 A1: Bun's will-close guard asks whether the window may close.
			// The guard flushes a file-backed document's edits or prompts for an
			// untitled one (DiscardChangesDialog). Bun treats 3 s of silence as
			// allow, so a flush that outlives that just lets the window close.
			confirmClose: async () => {
				const { ensureSafeToDiscard } = await import("./hooks/useFileActions");
				return { allow: await ensureSafeToDiscard() };
			},
		},
		messages: {
			pushFileChanged: (msg) => {
				import("./rpcHandlers").then(({ handlePushFileChanged }) => {
					handlePushFileChanged(msg);
				});
			},
			pushStatusUpdate: (msg) => {
				import("./rpcHandlers").then(({ handlePushStatusUpdate }) => {
					handlePushStatusUpdate(msg);
				});
			},
			pushEventLog: (msg) => {
				import("./rpcHandlers").then(({ handlePushEventLog }) => {
					handlePushEventLog(msg);
				});
			},
			pushEventApiState: (msg) => {
				import("./rpcHandlers").then(({ handlePushEventApiState }) => {
					handlePushEventApiState(msg);
				});
			},
			pushEventApiError: (msg) => {
				import("./rpcHandlers").then(({ handlePushEventApiError }) => {
					handlePushEventApiError(msg);
				});
			},
			pushUpdateState: (msg) => {
				import("./rpcHandlers").then(({ handlePushUpdateState }) => {
					handlePushUpdateState(msg);
				});
			},
			// v0.8.3 Phase 4: ThemeProvider subscribes via onThemesChanged below.
			// Not routed through rpcHandlers: themeStore imports this module, and
			// a handler reaching it from here would close an import cycle.
			pushThemesChanged: () => {
				for (const listener of themesChangedListeners) listener();
			},
			pushOwnershipMap: (msg) => {
				// Ownership map is consumed by refMap — see index.ts bun side.
				// No renderer-side action needed currently.
				void msg;
			},
		},
	},
});

// Electroview constructor throws in regular browsers (HMR dev mode)
// because the WebSocket URL requires Electrobun's native context.
// Graceful fallback keeps React rendering for UI development.
let instance: Electroview<typeof rpc> | null = null;
try {
	instance = new Electroview({ rpc });
} catch {
	// Running outside Electrobun (e.g. localhost:5173 in browser)
}

export const electroview = instance;

/**
 * pullEventApiStateOnMount — request the Bun process's current Event API state
 * and seed eventApiStore. The Bun-side initial push races bundle load and is
 * dropped silently if the renderer's RPC handlers haven't registered yet,
 * leaving the pill and Welcome URL line stuck at "off".
 */
export async function pullEventApiStateOnMount(): Promise<void> {
	if (!electroview?.rpc) return;
	try {
		const state = await electroview.rpc.request.getEventApiState({});
		const { useEventApiStore } = await import("./store/eventApiStore");
		useEventApiStore.getState().setState(state);
	} catch {
		// Bun may still be starting; the push from onConnectionChange / onError
		// will fill in later if it lands after handlers register.
	}
}

/**
 * pushAllowlistFromStore — collect all node IDs from the current schema and send
 * them with the roadmap's statuses to the Bun process: its statusConfig ids, or
 * the built-in four when it has none (statusListOf, the list the agent tools
 * check status inputs against). Called on mount and on every dataKey /
 * statusConfig change (RESEARCH §2.3 Pitfall 3, I-01 resolution).
 *
 * Uses `schema.nodes` (NOT schema.rootNodes — verified 2026-04-23).
 */
type StatusSchema = Parameters<typeof statusListOf>[0];

/**
 * Category names the Event API takes as aliases, as the MCP tools do
 * (agentRpcHandler resolveStatus): each maps to the roadmap's default status
 * of that category; a category name the roadmap declares as an id stays that id.
 */
function statusAliasesOf(schema: StatusSchema): Record<string, string> {
	const aliases: Record<string, string> = {};
	for (const category of STATUS_CATEGORIES) {
		const status = defaultStatusFor(schema, category);
		if (!isDeclaredStatus(schema, category) && isDeclaredStatus(schema, status))
			aliases[category] = status;
	}
	return aliases;
}

export async function pushAllowlistFromStore(): Promise<void> {
	const { schema } = useRoadmapStore.getState();
	if (!schema) return;

	const nodeIds: string[] = [];
	const walk = (n: RoadmapNode) => {
		nodeIds.push(n.id);
		n.children?.forEach(walk);
	};
	schema.nodes.forEach(walk);

	const statusIds = statusListOf(schema).map((e) => e.id);

	try {
		await electroview?.rpc?.request.setNodeAllowlist({
			nodeIds,
			statusIds,
			statusAliases: statusAliasesOf(schema),
		});
	} catch {
		// RPC may fail during startup before Bun is ready; silently ignore
	}
}
