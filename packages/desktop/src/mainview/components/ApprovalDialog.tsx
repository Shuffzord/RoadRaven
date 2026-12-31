import * as Dialog from "@radix-ui/react-dialog";
import { useRef } from "react";
import type { ApprovalQuestion } from "../../../../../shared/checks";
import { CHECK_DENY_LABEL, CHECK_YES_LABEL } from "../lib/domContract";
import { useProofStore } from "../store/proofStore";
import {
	dialogButtonRowStyle,
	dialogDescriptionStyle,
	dialogPrimaryButtonStyle,
	dialogScrollContentStyle,
	dialogSecondaryButtonStyle,
	dialogTitleStyle,
} from "./dialogStyles";

function Question({ question }: { question: ApprovalQuestion }) {
	return (
		<>
			<Dialog.Title style={dialogTitleStyle}>{question.message}</Dialog.Title>
			{question.commands.map((command) => (
				<pre
					key={command}
					className="mt-3 rounded-[6px] bg-rv-bg-input px-3 py-2 font-mono text-[13px] text-rv-text-primary whitespace-pre-wrap [overflow-wrap:anywhere]"
				>
					{command}
				</pre>
			))}
			<p className="mt-3 text-[12px] text-rv-text-secondary [overflow-wrap:anywhere]">
				Project: {question.folder}
			</p>
			<Dialog.Description style={dialogDescriptionStyle}>
				{question.note}
			</Dialog.Description>
		</>
	);
}

/**
 * Asks whether a check's command may run (docs/node-proof.md, rule 2). In the
 * app's own window: a native one can fall behind it, and holds up the main
 * process, and with it every agent, until it is found. Escape and a click
 * outside mean no. Initial focus: no.
 */
export function ApprovalDialog() {
	const asking = useProofStore((s) => s.asking);
	const noRef = useRef<HTMLButtonElement>(null);
	return (
		<Dialog.Root
			open={asking !== null}
			onOpenChange={(open) => {
				if (!open) asking?.answer(false);
			}}
		>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[10001] bg-black/60" />
				{asking && (
					<Dialog.Content
						aria-modal="true"
						style={{ ...dialogScrollContentStyle, zIndex: 10002 }}
						onOpenAutoFocus={(e) => {
							e.preventDefault();
							noRef.current?.focus();
						}}
					>
						<Question question={asking.question} />
						<div style={dialogButtonRowStyle}>
							<button
								ref={noRef}
								type="button"
								onClick={() => asking.answer(false)}
								style={dialogSecondaryButtonStyle}
							>
								{CHECK_DENY_LABEL}
							</button>
							<button
								type="button"
								onClick={() => asking.answer(true)}
								style={dialogPrimaryButtonStyle}
							>
								{CHECK_YES_LABEL}
							</button>
						</div>
					</Dialog.Content>
				)}
			</Dialog.Portal>
		</Dialog.Root>
	);
}
