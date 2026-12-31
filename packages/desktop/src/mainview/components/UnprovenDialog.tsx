import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import type { CheckState } from "../../../../../shared/checks";
import {
	acceptUnproven,
	approveChecks,
	refreshProof,
	runChecks,
} from "../lib/checks";
import { CHECK_RUN_LABEL, DONE_ANYWAY_LABEL } from "../lib/domContract";
import { changeStatus } from "../lib/proofGate";
import { proofText } from "../lib/proofText";
import { type UnprovenMove, useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";
import {
	dialogButtonRowStyle,
	dialogContentStyle,
	dialogDescriptionStyle,
	dialogPrimaryButtonStyle,
	dialogSecondaryButtonStyle,
	dialogTitleStyle,
} from "./dialogStyles";

const RUN_WAIT_MS = 100_000;

function BlockerRow({ state }: { state: CheckState }) {
	const title = useRoadmapStore((s) => s.nodeIndex.get(state.nodeId)?.title);
	return (
		<li className="mt-1">
			<span className="text-rv-text-primary">{title}</span>
			{": "}
			{proofText(state, false).text}
			{state.reason ? ` (${state.reason})` : ""}
		</li>
	);
}

/** Your word is kept with a node's own check; a task without one has none. */
const isOwn = ({ nodeId, blockers }: UnprovenMove) =>
	blockers.some((b) => b.nodeId === nodeId);

/** Your own move to done on a node whose checks have not passed. */
export function UnprovenDialog() {
	const pending = useProofStore((s) => s.pending);
	const setPending = useProofStore((s) => s.setPending);
	const [running, setRunning] = useState(false);

	const runAndRetry = async ({ nodeId, status, blockers }: UnprovenMove) => {
		setRunning(true);
		const nodeIds = blockers.map((b) => b.nodeId);
		if (blockers.some((b) => b.state === "needs-approval"))
			await approveChecks(nodeIds);
		await runChecks(nodeIds, RUN_WAIT_MS, true);
		await refreshProof();
		setRunning(false);
		setPending(null);
		// Opens this window again when a check still has not passed.
		await changeStatus(nodeId, status);
	};

	const doneAnyway = async (move: UnprovenMove) => {
		const { nodeId, status } = move;
		setPending(null);
		if (isOwn(move)) await acceptUnproven(nodeId);
		useRoadmapStore.getState().updateNodeStatus(nodeId, status);
		await refreshProof();
	};

	return (
		<Dialog.Root
			open={!!pending}
			onOpenChange={(open) => {
				if (!open && !running) setPending(null);
			}}
		>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[9999] bg-black/60" />
				<Dialog.Content aria-modal="true" style={dialogContentStyle}>
					<Dialog.Title style={dialogTitleStyle}>
						This is not proven yet
					</Dialog.Title>
					<Dialog.Description style={dialogDescriptionStyle}>
						A check has not passed for the current commit. Mark the node done
						anyway and its card says{" "}
						{pending && isOwn(pending)
							? "“Accepted by you”"
							: "“Done without proof”"}
						.
					</Dialog.Description>
					<ul className="mt-2 text-[12px] text-rv-text-secondary break-words">
						{pending?.blockers.map((state) => (
							<BlockerRow key={state.nodeId} state={state} />
						))}
					</ul>
					<div style={dialogButtonRowStyle}>
						<button
							type="button"
							disabled={running}
							onClick={() => setPending(null)}
							style={dialogSecondaryButtonStyle}
						>
							Cancel
						</button>
						<button
							type="button"
							disabled={running}
							onClick={() => pending && void doneAnyway(pending)}
							style={dialogSecondaryButtonStyle}
						>
							{DONE_ANYWAY_LABEL}
						</button>
						{pending?.blockers.some((b) => b.state !== "unavailable") && (
							<button
								type="button"
								disabled={running}
								onClick={() => void runAndRetry(pending)}
								style={dialogPrimaryButtonStyle}
							>
								{running ? "Checking…" : CHECK_RUN_LABEL}
							</button>
						)}
					</div>
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
