// Keeps the tab's document equal to the host's (browser mode). The host holds
// the document; this tab mirrors it and sends the user's edits back.
//
//   host → tab   `browser.snapshot`: applied to the stores the way an agent
//                edit lands on the desktop — outside the undo ring, without
//                touching search, selection or camera, and without a new tree
//                when only node fields changed.
//   tab → host   `browser.docSync`: the whole schema, built on the host
//                revision this module last saw (`base`). The host refuses it
//                when it has moved on; the snapshot it sent meanwhile is then
//                merged with the unsent edits (merge3.ts in core) and the
//                result sent again on the new base.
//
// Edits made while the host is away stay in the tab. When it is back with the
// same document they are merged in; when it is back with another one, or with
// none, the tab keeps its copy and asks the user which to keep.
//
// `base` is this module's own record of the host's content and revision. The
// store's agentRevision counter is not used for it: every local edit bumps
// that one. It is only set to the host's value so the two read the same.
//
// The parts, each with its own state:
//   docBase.ts          `base` and the rules read off it (pure)
//   snapshotToStore.ts  writing a host state into the stores
//   storeWatch.ts       telling this module's store writes from the user's edits
//   editOutbox.ts       debounce, sending, flush, the wait after a refusal
//   documentGate.ts     the tab's own save and open/new/close calls
//   replaceQuestion.ts  the question, held back until the user answers
//   saveLedger.ts       whether the tab has anything for the host to save
// This file holds `base`, takes the host's states in (`receive`) and carries
// out the user's answer to the question.

import { merge3 } from "../../../../../packages/core/src/merge3";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type {
	DiscardConsent,
	DocSnapshot,
	SyncStamp,
} from "../../../../../shared/browserProtocol";
import { basename } from "../lib/filePath";
import { useRoadmapStore } from "../store/roadmapStore";
import { useToastStore } from "../store/toastStore";
import {
	type Base,
	baseOf,
	contentAfter,
	isOwnDocument,
	NO_BASE,
	replacesUnsentEdits,
} from "./docBase";
import { createDocumentGate } from "./documentGate";
import { createEditOutbox, type DocSyncLink } from "./editOutbox";
import { createReplaceQuestion } from "./replaceQuestion";
import type { ReplaceChoice } from "./replaceStore";
import { createSaveLedger } from "./saveLedger";
import { applyKeepingView, replaceDocument } from "./snapshotToStore";
import { createStoreWatch, type Store } from "./storeWatch";

type Forward = (params?: unknown) => Promise<unknown>;

export interface DocSyncOptions {
	/** Trailing debounce of local edits before they are sent. */
	debounceMs?: number;
	/** How long a save waits for the tab's edits to reach the host. */
	flushWaitMs?: number;
	/** How long to wait for the snapshot a refusal announced before asking. */
	resyncAfterMs?: number;
}

export interface DocSync {
	/** The snapshot of a (re)connect: the host's state, whatever its revision
	 *  (a restarted host counts from the start again). */
	applyHello(snapshot: DocSnapshot): void;
	/** A `browser.snapshot` message. */
	applySnapshot(snapshot: DocSnapshot): void;
	/** Send unsent edits now and wait until the host has them. False when
	 *  that could not be reached (not connected, or out of time). */
	flush(): Promise<boolean>;
	/** DocumentGate for the calls that replace or save the document. */
	gate(method: string, params: unknown, forward: Forward): Promise<unknown>;
	/** Run after every applied host state (deferred view commands). */
	onApplied(listener: () => void): void;
	/** Watch the store and the page; returns the undo. */
	start(): () => void;
	/** The host state this tab is built on (tests, diagnostics). */
	base(): SyncStamp;
}

export function createDocSync(
	link: DocSyncLink,
	options: DocSyncOptions = {},
): DocSync {
	let base: Base = NO_BASE;
	// A snapshot that came while it could not be looked at: a document call
	// of this tab, or an edit, was on its way to the host.
	let deferred: { snapshot: DocSnapshot; hello: boolean } | null = null;
	const appliedListeners = new Set<() => void>();
	// The host revision the user was last asked about before its roadmap is
	// replaced: the app's discard prompt, or "Keep mine". It goes out with the
	// next request that replaces the roadmap, once (browserProtocol.ts
	// DiscardConsent); the host takes it only while it is at that revision.
	// `foreign`: a host state came in since, someone else's work the user was
	// not asked about. Without one the word covers the tab's own edits that
	// the host has taken meanwhile, which also move its revision.
	let consent: { revision: number; foreign: boolean } | null = null;

	const tab = createStoreWatch();
	const ledger = createSaveLedger();
	const question = createReplaceQuestion(tab, answer);
	const outbox = createEditOutbox({
		link,
		tab,
		debounceMs: options.debounceMs ?? 40,
		flushWaitMs: options.flushWaitMs ?? 30_000,
		resyncAfterMs: options.resyncAfterMs ?? 1000,
		base: () => base,
		setBase,
		onSent: ledger.sent,
		gated: () => gate.gated(),
		asking: () => question.held() !== null,
		takeDiscard,
		onHello: (snapshot) => receive(snapshot, true),
		onRefused: tellRefused,
		onHostKeepsWork: () => void askWhichToKeep(),
		onSettled: drain,
	});
	const gate = createDocumentGate({
		tab,
		ledger,
		outbox,
		base: () => base,
		setBase,
		takeDiscard,
		onReleased: drain,
	});

	/** The host answered an edit with an error. The edit stays in the tab's
	 *  store; the user learns once why it is not saved (editOutbox.ts does
	 *  not send the same document again). */
	function tellRefused(reason: string): void {
		useToastStore.getState().pushToast({
			type: "file_error",
			source: "sync",
			detail: `RoadRaven did not take this tab's last edit, so it is not saved yet: ${reason}. The edit stays in this tab; change the roadmap and it is sent again.`,
		});
	}

	function takeDiscard(): DiscardConsent | undefined {
		const given = consent;
		consent = null;
		if (!given) return undefined;
		return { revision: given.foreign ? given.revision : base.revision };
	}

	/**
	 * The tab holds a roadmap of its own (a sample, one it kept) and the host
	 * will not start one for it: the host's untitled roadmap has unsaved work
	 * the user was not asked about as it is now. They are asked, with the
	 * host's roadmap as it is (the same question as after a reconnect).
	 */
	async function askWhichToKeep(): Promise<void> {
		const hello = (await link
			.request("browser.hello", {}, { queue: false })
			.catch(() => null)) as { snapshot: DocSnapshot } | null;
		// The connection went; its return brings a hello of its own.
		if (!hello) return;
		outbox.halt();
		question.ask(hello.snapshot);
	}

	function setBase(next: Base): void {
		base = next;
		outbox.rebased();
	}

	/** Put a host state into the stores: over the tab's document when it is
	 *  the same one, in its place when it is another. */
	function apply(
		state: Store,
		previous: Base,
		snapshot: DocSnapshot,
		replace = false,
	): void {
		const target = replace ? null : contentAfter(state, previous, snapshot);
		tab.write(() => {
			if (target) applyKeepingView(target, snapshot);
			else replaceDocument(snapshot);
		});
		// A replaced document leaves nothing of this tab's to save.
		if (!target) ledger.confirm(ledger.mark());
		outbox.wake();
		for (const listener of [...appliedListeners]) listener();
		// Merged edits still have to reach the host, on the new base.
		outbox.schedule(0);
	}

	/** "Use the host's": the edits go, the host's newest state comes in. */
	function takeHosts(snapshot: DocSnapshot): void {
		const state = tab.state();
		const previous = base;
		question.stop();
		setBase(baseOf(snapshot));
		apply(state, previous, snapshot, true);
	}

	/** "Keep mine" for a file: the host opens that file again, and the edits
	 *  are merged into what it reads from disk and sent. */
	async function reopenMine(path: string, asked: number): Promise<void> {
		// "Keep mine" is the user's word about the roadmap the host has now.
		const request = { path, _discard: { revision: asked } };
		const answer = (await link
			.request("loadFile", request, { queue: false })
			.catch(() => null)) as {
			data?: RoadmapSchema | null;
			linkedFiles?: string[];
			_sync?: SyncStamp;
		} | null;
		const local = tab.state().schema;
		const before = base.schema;
		if (!answer?.data || !answer._sync || !local || !before) {
			question.failed(`RoadRaven could not open ${basename(path)} again.`);
			return;
		}
		const { docKey, revision } = answer._sync;
		const merged = merge3(before, local, answer.data);
		question.stop();
		setBase({ docKey, revision, schema: structuredClone(answer.data) });
		tab.write(() =>
			applyKeepingView(merged, {
				docKey,
				revision,
				schema: merged,
				filePath: path,
				isUntitled: false,
				unsaved: false,
				linkedFiles: answer.linkedFiles ?? [],
				liveEventMeta: {},
			}),
		);
		outbox.schedule(0);
	}

	/** "Keep mine": the tab's copy becomes the host's document. */
	function keepMine(snapshot: DocSnapshot): void {
		const path = tab.state().filePath;
		if (path !== null) {
			question.busy();
			void reopenMine(path, snapshot.revision);
			return;
		}
		// An unsaved roadmap: from the host's state on, it is a document the
		// tab made by itself, and the ordinary path has the host take it. That
		// replaces the roadmap the user was shown: their word goes with it.
		consent = { revision: snapshot.revision, foreign: true };
		question.stop();
		setBase(baseOf(snapshot));
		outbox.schedule(0);
	}

	function answer(choice: ReplaceChoice, snapshot: DocSnapshot): void {
		if (choice === "host") takeHosts(snapshot);
		else keepMine(snapshot);
	}

	/** Whether `snapshot` is not for now: it waits for a document call of
	 *  this tab that is in flight, or it is old news. */
	function setAside(snapshot: DocSnapshot, hello: boolean): boolean {
		if (gate.gated()) {
			// Only the newest matters; each snapshot is the whole state.
			deferred = { snapshot, hello: hello || deferred?.hello === true };
			return true;
		}
		// Revisions grow across documents for as long as the host runs, so an
		// older one is old news whatever it is about. A hello is the state of
		// a host that may have started counting again.
		const known = question.held()?.revision ?? base.revision;
		return !hello && snapshot.revision < known;
	}

	function receive(snapshot: DocSnapshot, hello: boolean): void {
		if (setAside(snapshot, hello)) return;
		if (consent && snapshot.revision !== base.revision) consent.foreign = true;
		const state = tab.state();
		if (replacesUnsentEdits(state, base, snapshot)) {
			// An edit on its way to the host may still get in; its answer
			// decides whether there is anything to ask about.
			if (outbox.busy()) {
				deferred = { snapshot, hello };
			} else {
				// Nothing is applied or sent until the user answers.
				outbox.halt();
				question.ask(snapshot);
			}
			return;
		}
		// The host is back on the tab's document: nothing left to ask.
		if (question.held()) question.stop();
		const previous = base;
		setBase(baseOf(snapshot));
		if (isOwnDocument(state, previous)) {
			// The host is about to be asked to take the tab's document (adopt),
			// which replaces whatever this snapshot shows.
			outbox.schedule(0);
			return;
		}
		apply(state, previous, snapshot);
	}

	function drain(): void {
		if (gate.gated()) return;
		const waited = deferred;
		deferred = null;
		if (waited) receive(waited.snapshot, waited.hello);
		outbox.schedule(0);
	}

	function start(): () => void {
		const unwatch = tab.watch(() => outbox.schedule());
		// The app's discard prompt opened: the user is asked about the roadmap
		// as the host has it at this revision.
		const unprompt = useRoadmapStore.subscribe((next, prev) => {
			if (next.pendingDiscard && !prev.pendingDiscard) {
				consent = { revision: base.revision, foreign: false };
			}
		});
		// A tab that is closed or put away must not sit on an edit.
		const onVisibility = (): void => {
			if (document.visibilityState === "hidden") outbox.sendNow();
		};
		// Ctrl+S, the save indicator's retry: the user asks for a write even
		// when this tab has nothing unsent.
		window.addEventListener("roadraven:trigger-save", ledger.requested);
		window.addEventListener("pagehide", outbox.sendNow);
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			unwatch();
			unprompt();
			outbox.halt();
			window.removeEventListener("roadraven:trigger-save", ledger.requested);
			window.removeEventListener("pagehide", outbox.sendNow);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}

	return {
		applyHello: (snapshot) => receive(snapshot, true),
		applySnapshot: (snapshot) => receive(snapshot, false),
		flush: outbox.flush,
		gate: gate.gate,
		onApplied: (listener) => {
			appliedListeners.add(listener);
		},
		start,
		base: () => ({ docKey: base.docKey, revision: base.revision }),
	};
}
