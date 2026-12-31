import * as Dialog from "@radix-ui/react-dialog";
import { useRef } from "react";
import {
	dialogButtonRowStyle,
	dialogContentStyle,
	dialogDescriptionStyle,
	dialogErrorTextStyle,
	dialogPrimaryButtonStyle,
	dialogSecondaryButtonStyle,
	dialogTitleStyle,
} from "../components/dialogStyles";
import { basename } from "../lib/filePath";
import { type PendingReplace, useReplaceStore } from "./replaceStore";

/** What the host has open now, as a sentence. */
function hostSentence(pending: PendingReplace): string {
	if (!pending.hostHasDocument) return "RoadRaven has no roadmap open now.";
	const name = pending.hostFile
		? basename(pending.hostFile)
		: "another roadmap";
	return `RoadRaven now has ${name} open.`;
}

/** What the tab would lose, as a sentence. */
function mineSentence(pending: PendingReplace): string {
	const name = pending.mineFile
		? basename(pending.mineFile)
		: "an unsaved roadmap";
	return `This tab still has edits to ${name} that RoadRaven never received.`;
}

/**
 * Asked when the host comes back with another roadmap, or none, while this
 * tab holds edits it never got to send (browser mode, docSync.ts). The tab's
 * copy stays on screen behind it; nothing is applied or sent until one of
 * the two is chosen, so Escape and a click outside do not close it.
 * Initial focus: Keep mine, the choice that loses nothing.
 */
export function ReplaceDialog() {
	const pending = useReplaceStore((s) => s.pending);
	const keepRef = useRef<HTMLButtonElement>(null);
	return (
		<Dialog.Root open={pending !== null}>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[10001] bg-black/60" />
				{pending && (
					<Dialog.Content
						aria-modal="true"
						style={{ ...dialogContentStyle, width: 440, zIndex: 10002 }}
						onEscapeKeyDown={(e) => e.preventDefault()}
						onPointerDownOutside={(e) => e.preventDefault()}
						onInteractOutside={(e) => e.preventDefault()}
						onOpenAutoFocus={(e) => {
							e.preventDefault();
							keepRef.current?.focus();
						}}
					>
						<Dialog.Title style={dialogTitleStyle}>
							Keep the edits in this tab?
						</Dialog.Title>
						<Dialog.Description style={dialogDescriptionStyle}>
							{hostSentence(pending)} {mineSentence(pending)} Keep mine opens
							your copy in RoadRaven again, with those edits. Use RoadRaven's
							drops them.
						</Dialog.Description>
						{pending.error && (
							<div role="alert" style={dialogErrorTextStyle}>
								{pending.error}
							</div>
						)}
						<div style={dialogButtonRowStyle}>
							<button
								type="button"
								disabled={pending.busy}
								onClick={() => pending.resolve("host")}
								style={{
									...dialogSecondaryButtonStyle,
									color: "var(--rv-status-blocked)",
								}}
							>
								Use RoadRaven's
							</button>
							<button
								ref={keepRef}
								type="button"
								disabled={pending.busy}
								onClick={() => pending.resolve("mine")}
								style={dialogPrimaryButtonStyle}
							>
								Keep mine
							</button>
						</div>
					</Dialog.Content>
				)}
			</Dialog.Portal>
		</Dialog.Root>
	);
}
