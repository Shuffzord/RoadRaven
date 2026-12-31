import { useEffect, useState } from "react";
import { useBrowserModeStore } from "../store/browserModeStore";
import { hostLink, type LinkState } from "./hostLink";
import { useStopNoticeStore } from "./stopNotice";

/**
 * What the tab shows while it has no host (browser mode): a quiet line at
 * the top of the window. Edits made meanwhile stay in the tab; when the host
 * is back they are merged into its document, or, if it then has another one
 * open, the user is asked which to keep (docSync.ts, ReplaceDialog.tsx).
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

const PILL_CLASS =
	"fixed left-1/2 top-2 z-[10003] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-md border border-rv-border bg-rv-bg-elevated px-3 py-1.5 text-[12px] text-rv-text-primary";
const PILL_STYLE = { boxShadow: "var(--rv-shadow-config)" };

/**
 * The host stopped on purpose and no other took over (stopNotice.ts). Shown
 * once per browser session, in place of the reconnect line, until dismissed.
 * The app is mentioned only where there is one to get (not on macOS).
 */
function StopNotice() {
	const appLink = useBrowserModeStore((s) => s.appLink);
	return (
		<div className={PILL_CLASS} style={PILL_STYLE}>
			<span role="status" aria-live="polite">
				RoadRaven stopped with your agent session.
				{appLink && (
					<>
						{" The desktop app keeps running."}
						<a
							href={appLink}
							target="_blank"
							rel="noopener"
							className="ml-2 text-rv-accent underline"
						>
							Get the app
						</a>
					</>
				)}
			</span>
			<button
				type="button"
				aria-label="Dismiss"
				onClick={() => useStopNoticeStore.setState({ phase: "none" })}
				className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-rv-text-tertiary hover:bg-rv-bg-hover hover:text-rv-text-primary"
			>
				<svg
					aria-hidden="true"
					width="10"
					height="10"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.5"
					strokeLinecap="round"
				>
					<path d="M6 6l12 12M18 6L6 18" />
				</svg>
			</button>
		</div>
	);
}

export function ConnectionBanner() {
	const [state, setState] = useState<LinkState | null>(null);
	useEffect(() => hostLink().onState(setState), []);
	const stop = useStopNoticeStore((s) => s.phase);
	// After a goodbye: nothing while another host may still take over, then
	// the stop message instead of the reconnect line, never both.
	if (stop === "grace") return null;
	if (stop === "shown") return <StopNotice />;
	const text = state && connectionText(state);
	if (!text) return null;
	return (
		<div
			role="status"
			aria-live="polite"
			className={PILL_CLASS}
			style={PILL_STYLE}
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
