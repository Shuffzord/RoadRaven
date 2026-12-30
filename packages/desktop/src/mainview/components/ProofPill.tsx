import { useShallow } from "zustand/react/shallow";
import { approveChecks } from "../lib/checks";
import { useProofStore } from "../store/proofStore";

/** Status bar: checks that wait for your OK. A click asks for all of them. */
export function ProofPill() {
	const waiting = useProofStore(
		useShallow((s) =>
			Object.values(s.states)
				.filter((state) => state.state === "needs-approval")
				.map((state) => state.nodeId),
		),
	);
	if (waiting.length === 0) return null;
	return (
		<button
			type="button"
			onClick={() => void approveChecks(waiting)}
			title="Agents cannot run a check, or mark its node done, before you allow it."
			className="px-1 rounded-[4px] font-semibold text-rv-status-blocked hover:bg-rv-bg-hover cursor-pointer"
		>
			{waiting.length === 1
				? "1 check needs your OK"
				: `${waiting.length} checks need your OK`}
		</button>
	);
}
