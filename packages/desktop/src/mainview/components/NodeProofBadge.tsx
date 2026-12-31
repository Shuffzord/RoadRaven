import { isDone } from "../../../../../packages/core/src/statusCategory";
import { TEXT_NODE_TOKEN } from "../../../../../shared/themeContract";
import { NODE_PROOF_ATTR } from "../lib/domContract";
import { BARE_DONE, proofText } from "../lib/proofText";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";

/**
 * The card's proof line: where the node's own check stands, or that nothing
 * vouches for a done node. Nothing on any other node.
 */
export function NodeProofBadge({ nodeId }: { nodeId: string | undefined }) {
	const state = useProofStore((s) => (nodeId ? s.states[nodeId] : undefined));
	const done = useRoadmapStore((s) => {
		const status = nodeId ? s.nodeIndex.get(nodeId)?.status : undefined;
		return status !== undefined && isDone(s.schema ?? {}, status);
	});
	const bare = useProofStore((s) => (nodeId ? s.bareDone[nodeId] : undefined));
	const line = state
		? proofText(state, done)
		: done && bare
			? BARE_DONE[bare]
			: null;
	if (!line) return null;
	const { text, tone } = line;
	return (
		<div
			className={`mt-[4px] text-[11px] leading-[1.3] ${tone === "plain" ? "font-normal" : "font-semibold"}`}
			{...{ [NODE_PROOF_ATTR]: state?.state ?? bare }}
			// Card ink on every theme; the mark and the words carry the meaning.
			style={{ color: `var(${TEXT_NODE_TOKEN}, var(--rv-text-primary))` }}
			title={state?.reason}
		>
			{text}
		</div>
	);
}
