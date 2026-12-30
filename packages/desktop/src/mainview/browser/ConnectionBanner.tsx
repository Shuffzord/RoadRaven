import { useEffect, useState } from "react";
import { hostLink, type LinkState } from "./hostLink";

/**
 * What the tab shows while it has no host (browser mode): a quiet line at
 * the top of the window. Edits made meanwhile stay in the tab and are merged
 * into the host's document when it is back (docSync.ts).
 */
export function connectionText(state: LinkState): string | null {
	if (state.status === "open") return null;
	if (state.refused) {
		return "RoadRaven did not accept this tab. Open the link your agent printed again, or run npx @roadraven/mcp.";
	}
	return state.status === "connecting"
		? "Connecting to RoadRaven…"
		: "Reconnecting to RoadRaven…";
}

export function ConnectionBanner() {
	const [state, setState] = useState<LinkState | null>(null);
	useEffect(() => hostLink().onState(setState), []);
	const text = state && connectionText(state);
	if (!text) return null;
	return (
		<div
			role="status"
			aria-live="polite"
			className="fixed left-1/2 top-2 z-[10003] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-md border border-rv-border bg-rv-bg-elevated px-3 py-1.5 text-[12px] text-rv-text-primary"
			style={{ boxShadow: "var(--rv-shadow-config)" }}
		>
			<span
				aria-hidden="true"
				className={`h-[7px] w-[7px] shrink-0 rounded-full ${
					state?.refused
						? "bg-rv-status-blocked"
						: "bg-rv-status-in-progress motion-safe:animate-pulse"
				}`}
			/>
			<span>{text}</span>
		</div>
	);
}
