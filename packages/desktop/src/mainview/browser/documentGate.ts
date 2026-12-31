// The tab's own document calls on their way to the host (browser mode):
// saveFile, and the calls that replace the document (loadFile, newFile,
// closeFile, saveFileAs). electroviewWs.ts routes them through `gate`.
//
// The tab's unsent edits have to reach the host before such a call, and the
// stamp on its answer says which host state the tab stands on afterwards.

import type { SyncStamp } from "../../../../../shared/browserProtocol";
import { useToastStore } from "../store/toastStore";
import { type Base, baseAfterAnswer } from "./docBase";
import type { EditOutbox } from "./editOutbox";
import type { SaveLedger } from "./saveLedger";
import type { StoreWatch } from "./storeWatch";

type Forward = (params?: unknown) => Promise<unknown>;

const NOT_RECEIVED =
	"RoadRaven has not received this tab's edits yet. They stay in this tab; saving works again once it has them.";

export interface GateDeps {
	tab: StoreWatch;
	ledger: SaveLedger;
	outbox: Pick<EditOutbox, "plan" | "busy" | "flush">;
	base(): Base;
	setBase(next: Base): void;
	/** The last document call in flight was answered and the caller has
	 *  applied the answer: what waited for it can go on. */
	onReleased(): void;
}

export interface DocumentGate {
	/** A document call of this tab is in flight. Snapshots wait for it: the
	 *  caller compares the store before and after its call and treats a change
	 *  in between as a conflict (useFileActions.ts isConflicted). */
	gated(): boolean;
	/** DocumentGate for the calls that replace or save the document. */
	gate(method: string, params: unknown, forward: Forward): Promise<unknown>;
}

export function createDocumentGate(deps: GateDeps): DocumentGate {
	const { tab, ledger, outbox } = deps;
	let gated = 0;

	/** The tab's copy at this moment, and the host state it stands on. */
	function current(params: unknown): unknown {
		const schema = tab.state().schema;
		const base = deps.base();
		const stamp: SyncStamp = { docKey: base.docKey, revision: base.revision };
		return {
			...(params as Record<string, unknown>),
			...(schema ? { schema } : {}),
			_sync: stamp,
		};
	}

	/** Nothing of this tab's is unsaved and nothing is on its way to the host:
	 *  the change that woke autosave came from the host, which saves its own. */
	function nothingToSave(): boolean {
		return !outbox.busy() && ledger.settled() && outbox.plan() === "idle";
	}

	async function saveThroughHost(
		params: unknown,
		forward: Forward,
	): Promise<unknown> {
		// The edits travel as browser.docSync, which the host checks against
		// its revision. The save itself then only asks the host to write.
		if (!(await outbox.flush())) throw new Error(NOT_RECEIVED);
		if (ledger.settled()) return { ok: true };
		ledger.takeRequest();
		const covered = ledger.mark();
		const result = (await forward(current(params))) as { ok?: boolean };
		if (result?.ok) ledger.confirm(covered);
		return result;
	}

	function gateSave(params: unknown, forward: Forward): Promise<unknown> {
		if (!nothingToSave()) return saveThroughHost(params, forward);
		// Autosave marks the document "saving" right before this call
		// (useAutosave.ts flushNowSerialized). Taking the mark back in the same
		// turn, before React renders it, keeps the indicator from flashing
		// "Saving…" each time an agent edits or the 30 s sweep comes round.
		if (tab.state().saveState === "saving") tab.patch({ saveState: "saved" });
		return Promise.resolve({ ok: true });
	}

	/**
	 * Save As is a save: like saveFile it goes out only once the host has
	 * this tab's edits. The host takes a save's content only from a connection
	 * that has shown it holds the host's revision (documentHost.ts
	 * adoptFromSave), so one sent with an edit still unacknowledged, or left
	 * waiting for the next connection, is written from the host's older copy
	 * and answered as saved. Not forwarded then: the answer is that of a
	 * cancelled dialog, so the tab stays as it is, unsaved, and a notice says
	 * why.
	 */
	function refuseSaveAs(): { filePath: null } {
		useToastStore.getState().pushToast({
			type: "file_error",
			source: "sync",
			detail: `Save As did not start. ${NOT_RECEIVED}`,
		});
		return { filePath: null };
	}

	async function gateChange(
		method: string,
		params: unknown,
		forward: Forward,
	): Promise<unknown> {
		const received = await outbox.flush();
		if (method === "saveFileAs" && !received) return refuseSaveAs();
		// The calls that replace the document go ahead either way: their
		// caller's guard (ensureSafeToDiscard) has saved the edits through
		// saveFile, which insists on the flush, or the user chose to discard
		// them. Waiting here would keep a user in a document whose edit the
		// host cannot take.
		gated++;
		const covered = ledger.mark();
		// A copy: the answer stands for what went out, not for what the user
		// changed in place while the path dialog was open.
		const sent =
			method === "saveFileAs" ? structuredClone(current(params)) : params;
		try {
			const result = await forward(sent);
			// The stamp on the answer: the host state the store is about to
			// equal once the caller has applied the answer.
			const next = baseAfterAnswer(deps.base(), method, sent, result);
			if (next) deps.setBase(next);
			const saved = (result as { filePath?: string | null } | null)?.filePath;
			if (method !== "saveFileAs" || saved) ledger.confirm(covered);
			return result;
		} finally {
			gated--;
			// A task later: the caller applies the answer in the same turn it
			// gets it, and what waited must find the store after that.
			if (gated === 0) setTimeout(deps.onReleased, 0);
		}
	}

	return {
		gated: () => gated > 0,
		gate: (method, params, forward) =>
			method === "saveFile"
				? gateSave(params, forward)
				: gateChange(method, params, forward),
	};
}
