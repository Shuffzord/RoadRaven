// Getting the tab's edits to the host (browser mode): a trailing debounce,
// one `browser.docSync` at a time built on the host revision the tab last saw
// (`base`), and the wait for the host's snapshot when it refuses one as stale.
//
// It owns the timers and what is in flight. What the tab knows of the host
// (`base`) belongs to docSync.ts, which hands it in and is told when an
// accepted edit moves it.

import { getLogger } from "@logtape/logtape";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type {
	BrowserHostRequests,
	DocSnapshot,
	SyncStamp,
} from "../../../../../shared/browserProtocol";
import { type Base, keyAfterEdit, type Plan, planFor } from "./docBase";
import type { StoreWatch } from "./storeWatch";

const log = getLogger(["webview", "browser", "sync"]);

type SyncResult = BrowserHostRequests["browser.docSync"]["response"];
type Hello = BrowserHostRequests["browser.hello"]["response"];

/** The transport as docSync needs it (hostLink.ts; a fake in tests). */
export interface DocSyncLink {
	isOpen(): boolean;
	request(
		method: string,
		params: unknown,
		options?: { queue?: boolean },
	): Promise<unknown>;
}

export interface OutboxDeps {
	link: DocSyncLink;
	tab: StoreWatch;
	/** Trailing debounce of local edits before they are sent. */
	debounceMs: number;
	/** How long a flush waits for the tab's edits to reach the host. */
	flushWaitMs: number;
	/** How long to wait for the snapshot a refusal announced before asking. */
	resyncAfterMs: number;
	base(): Base;
	setBase(next: Base): void;
	/** An edit went to the host (saveLedger.ts). */
	onSent(): void;
	/** A document call of this tab is in flight: nothing is sent meanwhile. */
	gated(): boolean;
	/** The user is being asked which document to keep: nothing is sent. */
	asking(): boolean;
	/** The host's state, asked for again after a misunderstanding. */
	onHello(snapshot: DocSnapshot): void;
	/** A send ended, whatever came of it. */
	onSettled(): void;
}

export interface EditOutbox {
	/** What there is to do for the tab's document right now. */
	plan(): Plan;
	/** Something is on its way to the host. */
	busy(): boolean;
	/** Send what is unsent after `delay` (default: the debounce). */
	schedule(delay?: number): void;
	/** Send what is unsent now, the debounce dropped. */
	sendNow(): void;
	/** Send unsent edits now and wait until the host has them. False when
	 *  that could not be reached (not connected, or out of time). */
	flush(): Promise<boolean>;
	/** Something happened that a waiting `flush` should look at. */
	wake(): void;
	/** `base` was set: a refused edit no longer waits for its snapshot. */
	rebased(): void;
	/** Drop the timers; nothing is sent until the next `schedule`. */
	halt(): void;
}

export function createEditOutbox(deps: OutboxDeps): EditOutbox {
	const { link, tab } = deps;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let resyncTimer: ReturnType<typeof setTimeout> | null = null;
	let pushing: Promise<void> | null = null;
	// The host refused an edit as stale and its snapshot has not arrived yet.
	let awaitingRebase = false;
	const waiting = new Set<() => void>();

	function wake(): void {
		for (const done of [...waiting]) done();
	}

	function plan(): Plan {
		return planFor(tab.state(), deps.base(), {
			asking: deps.asking(),
			awaitingRebase,
		});
	}

	function unschedule(): void {
		if (timer) clearTimeout(timer);
		timer = null;
	}

	function schedule(delay = deps.debounceMs): void {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			push();
		}, delay);
	}

	function armResync(): void {
		if (resyncTimer) return;
		resyncTimer = setTimeout(() => {
			resyncTimer = null;
			void resync();
		}, deps.resyncAfterMs);
	}

	async function resync(): Promise<void> {
		if (deps.gated() || !link.isOpen()) return;
		try {
			const hello = (await link.request(
				"browser.hello",
				{},
				{ queue: false },
			)) as Hello;
			deps.onHello(hello.snapshot);
		} catch {
			// The connection went; its return brings a hello of its own.
		}
	}

	/** Have the host start an unsaved document for the one the tab made. */
	async function adopt(): Promise<void> {
		const result = (await link.request("newFile", {}, { queue: false })) as {
			data?: RoadmapSchema;
			_sync?: SyncStamp;
		};
		if (!result?.data || !result._sync) {
			armResync();
			return;
		}
		deps.setBase({
			docKey: result._sync.docKey,
			revision: result._sync.revision,
			schema: structuredClone(result.data),
		});
	}

	async function sendEdits(schema: RoadmapSchema): Promise<void> {
		const sent = structuredClone(schema);
		const { docKey, revision } = deps.base();
		deps.onSent();
		const result = (await link.request(
			"browser.docSync",
			{ docKey, baseRevision: revision, schema: sent },
			{ queue: false },
		)) as SyncResult;
		if (deps.base().docKey !== docKey) return;
		if (result.ok) {
			// A snapshot of the same revision may have come first; it is the
			// host's own copy and stays.
			if (result.revision > deps.base().revision) {
				deps.setBase({
					docKey: keyAfterEdit(docKey, sent),
					revision: result.revision,
					schema: sent,
				});
			}
			const known = deps.base().revision;
			if (tab.state().agentRevision !== known) {
				tab.patch({ agentRevision: known });
			}
		} else if (deps.base().revision === revision) {
			log.debug`Host refused an edit (${result.reason}); waiting for its snapshot`;
			awaitingRebase = true;
			armResync();
		}
	}

	function push(): void {
		if (pushing || deps.gated() || !link.isOpen()) return;
		const next = plan();
		const schema = tab.state().schema;
		if (next === "resync") armResync();
		if (!schema || (next !== "adopt" && next !== "push")) return;
		const run = next === "adopt" ? adopt() : sendEdits(schema);
		pushing = run
			.catch(() => {
				// The connection went mid-call. Its return brings a hello, which
				// merges what is unsent and sends it again, or asks (docSync.ts
				// receive).
			})
			.finally(() => {
				pushing = null;
				wake();
				// A snapshot may have waited to learn whether this edit got in.
				deps.onSettled();
			});
	}

	async function flush(): Promise<boolean> {
		unschedule();
		const deadline = Date.now() + deps.flushWaitMs;
		for (;;) {
			const next = plan();
			if (next === "idle" && !pushing) return true;
			if (deps.gated() || deps.asking() || !link.isOpen()) return false;
			const left = deadline - Date.now();
			if (left <= 0) return false;
			push();
			await new Promise<void>((resolve) => {
				const done = (): void => {
					clearTimeout(limit);
					waiting.delete(done);
					resolve();
				};
				const limit = setTimeout(done, Math.min(left, 250));
				waiting.add(done);
			});
		}
	}

	return {
		plan,
		busy: () => pushing !== null,
		schedule,
		sendNow: () => {
			unschedule();
			push();
		},
		flush,
		wake,
		rebased: () => {
			awaitingRebase = false;
			if (resyncTimer) clearTimeout(resyncTimer);
			resyncTimer = null;
		},
		halt: () => {
			unschedule();
			if (resyncTimer) clearTimeout(resyncTimer);
			resyncTimer = null;
		},
	};
}
