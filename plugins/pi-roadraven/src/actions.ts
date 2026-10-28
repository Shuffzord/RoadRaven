// What the pane's buttons write to RoadRaven and tell the Pi agent, as the Claude Code HUD's
// register.tsx does it (its README's "What it does on your machine"): Send writes the UAT statuses
// in one updateNodes, appends each item note, then prompts the agent once; Next sets
// `priority: "next"` and leaves the session a note; Show in app reveals the node. Every write is
// built from a fresh read and carries its revision; a stale one is re-read and rebuilt once.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	type Decision,
	errText,
	framed,
	goneToast,
	nextPlan,
	nextText,
	notesFor,
	partialText,
	plainError,
	revealFailure,
	type SendPlan,
	sendLines,
	sendPlan,
	sentText,
	settledIds,
	skippedToast,
	type Update,
	uatNoteLine,
} from "@roadraven/hud-core/plan";
import { codeOf, flatten, isReadyUat } from "@roadraven/hud-core/roadmap";
import type { HudNode } from "@roadraven/hud-core/types";
import type { ClientError, RoadRavenClient } from "./client";
import type { PaneData } from "./pane";

// The customType of the notes the pane leaves in the session.
export const CUSTOM_TYPE = "roadraven";

type Level = "info" | "warning" | "error";

export type ActionsHost = {
	client: Pick<RoadRavenClient, "request" | "readRoadmap">;
	pi: Pick<ExtensionAPI, "sendUserMessage" | "sendMessage">;
	isIdle(): boolean;
	data(): PaneData;
	apply(fn: (d: PaneData) => void): void;
	notify(text: string, level: Level): void;
	refresh(): Promise<void>;
};

// A client error worded as the MCP server words it, `Error (<code>): message`, so hud-core reads it.
export const detailOf = (err: unknown) => {
	const code = (err as ClientError | undefined)?.code;
	return code ? `Error (${code}): ${errText(err)}` : errText(err);
};

const plain = (err: unknown) => plainError(detailOf(err));

// A note the agent reads with its next turn; it starts none (appended after a running turn).
export function tell(pi: Pick<ExtensionAPI, "sendMessage">, text: string) {
	pi.sendMessage(
		{ customType: CUSTOM_TYPE, content: framed(text), display: true },
		{ triggerTurn: false },
	);
}

export type Actions = ReturnType<typeof createActions>;

export function createActions(h: ActionsHost) {
	async function batchOnce<T extends { updates: Update[] }>(
		plan: (nodes: HudNode[]) => T,
	) {
		const { nodes, revision } = await h.client.readRoadmap();
		const p = plan(flatten(nodes));
		if (p.updates.length > 0)
			await h.client.request("updateNodes", {
				updates: p.updates,
				expectedRevision: revision,
			});
		return p;
	}

	// One atomic updateNodes built from a fresh read; a stale revision re-reads and rebuilds it once.
	async function batch<T extends { updates: Update[] }>(
		plan: (nodes: HudNode[]) => T,
	) {
		try {
			return await batchOnce(plan);
		} catch (err) {
			if (codeOf(detailOf(err)) !== "stale_write") throw err;
			return batchOnce(plan);
		}
	}

	// A prompt: idle, it starts a turn; busy, it runs on its own after the current one. Either way
	// the agent takes it up without the user's next prompt, so the pane says it is on it.
	function wake(text: string) {
		if (h.isIdle()) h.pi.sendUserMessage(framed(text));
		else h.pi.sendUserMessage(framed(text), { deliverAs: "followUp" });
		return true;
	}

	const drop = (ids: string[]) =>
		h.apply((d) => {
			for (const id of ids) delete d.decided[id];
		});

	// Each appended note drops its decision at once, so a resend never appends it again.
	async function appendItemNotes(
		items: HudNode[],
		why: Record<string, string | undefined>,
		chosen: Record<string, Decision>,
	) {
		for (const n of items) {
			const note = why[n.id];
			if (!note) continue;
			await h.client.request("updateNodeNotes", {
				nodeId: n.id,
				mode: "append",
				notes: uatNoteLine(chosen[n.id] ?? "pass", note),
			});
			drop([n.id]);
		}
	}

	function reportPartial(plan: SendPlan, lines: string[], err: unknown) {
		const left = h.data().decided;
		const missing = plan.items.filter((n) => left[n.id]);
		tell(h.pi, partialText(plan.items.length, lines, missing, detailOf(err)));
	}

	function finishSend(plan: SendPlan, lines: string[]) {
		const count = plan.items.length;
		const isAwake = wake(sentText(count, lines, h.data().noteText));
		h.apply((d) => {
			d.lastSent = { count, at: Date.now(), isAwake };
			d.decided = {};
			d.noteText = "";
			d.itemText = {};
		});
	}

	async function writeStatuses(
		marked: HudNode[],
		chosen: Record<string, Decision>,
	) {
		const plan = await batch((nodes) => sendPlan(marked, chosen, nodes));
		const why = notesFor(plan.items, h.data().itemText);
		// Written, and nothing left to append: done whatever happens next.
		drop(settledIds(plan, why));
		return { plan, why };
	}

	async function sendDecisions() {
		const chosen = { ...h.data().decided };
		const marked = h
			.data()
			.snap.nodes.filter((n) => isReadyUat(n) && chosen[n.id]);
		if (marked.length === 0)
			return h.notify(
				"RoadRaven · mark Pass or Fail on at least one UAT item first",
				"warning",
			);
		const { plan, why } = await writeStatuses(marked, chosen);
		if (plan.items.length === 0)
			return h.notify(
				`RoadRaven · nothing sent${skippedToast(plan)}`,
				"warning",
			);
		const lines = sendLines(plan, chosen, why);
		await appendItemNotes(plan.items, why, chosen).catch((err) => {
			reportPartial(plan, lines, err);
			throw err;
		});
		finishSend(plan, lines);
		h.notify(
			`RoadRaven · UAT sent: ${plan.items.length} item(s)${skippedToast(plan)}`,
			"info",
		);
	}

	async function markNext(n: HudNode) {
		const { updates } = await batch((nodes) => nextPlan(nodes, n.id));
		if (updates.length === 0) return h.notify(goneToast(n), "warning");
		tell(h.pi, nextText(n));
		h.notify(`RoadRaven · ${n.title} marked next`, "info");
	}

	return {
		// The `sending` flag is set before the first await: a second press while one runs does nothing.
		async send() {
			if (h.data().sending) return;
			h.apply((d) => {
				d.sending = true;
			});
			try {
				await sendDecisions();
			} catch (err) {
				h.notify(
					`RoadRaven · couldn't send UAT decisions: ${plain(err)}`,
					"error",
				);
			}
			h.apply((d) => {
				d.sending = false;
			});
			await h.refresh();
		},
		async next(id: string) {
			const n = h.data().snap.nodes.find((x) => x.id === id);
			if (!n) return;
			try {
				await markNext(n);
			} catch (err) {
				h.notify(
					`RoadRaven · couldn't mark ${n.title} next: ${plain(err)}`,
					"error",
				);
			}
			await h.refresh();
		},
		// RoadRaven selects and centres the node and comes to the front.
		async goTo(id: string) {
			try {
				await h.client.request("revealNode", { nodeId: id });
			} catch (err) {
				h.notify(
					revealFailure(detailOf(err), h.data().error === null),
					"warning",
				);
			}
		},
	};
}
