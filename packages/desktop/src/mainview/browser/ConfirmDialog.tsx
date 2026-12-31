import * as Dialog from "@radix-ui/react-dialog";
import { useRef } from "react";
import { create } from "zustand";
import type { BrowserTabRequests } from "../../../../../shared/browserProtocol";
import {
	dialogButtonRowStyle,
	dialogDescriptionStyle,
	dialogPrimaryButtonStyle,
	dialogScrollContentStyle,
	dialogSecondaryButtonStyle,
	dialogTitleStyle,
} from "../components/dialogStyles";

type Confirm = BrowserTabRequests["browser.confirm"];
interface Question {
	params: Confirm["params"];
	answer: (yes: boolean) => void;
}

/** Questions from the host, oldest first; the dialog shows the first. */
const useQuestions = create<{ waiting: Question[] }>(() => ({ waiting: [] }));

/** Ask what the host would ask in a native window (browser mode). */
export function askConfirm(
	params: Confirm["params"],
): Promise<Confirm["response"]> {
	return new Promise((resolve) => {
		const question: Question = {
			params,
			answer: (yes) => {
				useQuestions.setState((s) => ({
					waiting: s.waiting.filter((q) => q !== question),
				}));
				resolve({ yes });
			},
		};
		useQuestions.setState((s) => ({ waiting: [...s.waiting, question] }));
	});
}

/** Escape and a click outside mean no. Initial focus: no. */
export function ConfirmDialog() {
	const question = useQuestions((s) => s.waiting[0]);
	const noRef = useRef<HTMLButtonElement>(null);
	return (
		<Dialog.Root
			open={question !== undefined}
			onOpenChange={(open) => {
				if (!open) question?.answer(false);
			}}
		>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[10001] bg-black/60" />
				{question && (
					<Dialog.Content
						aria-modal="true"
						style={{ ...dialogScrollContentStyle, zIndex: 10002 }}
						onOpenAutoFocus={(e) => {
							e.preventDefault();
							noRef.current?.focus();
						}}
					>
						<Dialog.Title style={dialogTitleStyle}>
							{question.params.message}
						</Dialog.Title>
						<Dialog.Description
							style={{
								...dialogDescriptionStyle,
								whiteSpace: "pre-wrap",
								overflowWrap: "anywhere",
							}}
						>
							{question.params.detail}
						</Dialog.Description>
						<div style={dialogButtonRowStyle}>
							<button
								ref={noRef}
								type="button"
								onClick={() => question.answer(false)}
								style={dialogSecondaryButtonStyle}
							>
								{question.params.no}
							</button>
							<button
								type="button"
								onClick={() => question.answer(true)}
								style={dialogPrimaryButtonStyle}
							>
								{question.params.yes}
							</button>
						</div>
					</Dialog.Content>
				)}
			</Dialog.Portal>
		</Dialog.Root>
	);
}
