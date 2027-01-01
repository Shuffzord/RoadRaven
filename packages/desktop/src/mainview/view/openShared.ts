// What the address of this page asks to show, and putting it on the canvas.
import { checkOf } from "../../../../../packages/core/src/check";
import type { CheckState } from "../../../../../shared/checks";
import type {
	LeftOut,
	SharedProof,
	SharedRoadmap,
} from "../share/sharedRoadmap";
import { readFragment } from "../share/shareLink";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";
import { fetchRoadmap } from "./roadmapAddress";

export interface Opened extends SharedRoadmap {
	/** The host it was read from; absent when it came inside the link. */
	host?: string;
}

/** The roadmap this page's address names; null when it names none. */
export async function openShared(
	location: Pick<Location, "hash" | "search">,
): Promise<Opened | null> {
	const address = new URLSearchParams(location.search).get("url");
	if (address !== null && !location.hash.startsWith("#v"))
		return fetchRoadmap(address);
	return location.hash.length > 1 ? readFragment(location.hash) : null;
}

/** Puts it into the stores the canvas and the side panel read. */
export function showShared({ roadmap, proof }: SharedRoadmap): void {
	useRoadmapStore.getState().loadSchema(roadmap, null);
	const { nodeIndex } = useRoadmapStore.getState();
	// Ids come from a stranger: one named "constructor" must find nothing here.
	const states: Record<string, CheckState> = Object.create(null);
	for (const [nodeId, node] of nodeIndex)
		if (checkOf(node)) {
			const recorded = Object.hasOwn(proof, nodeId) ? proof[nodeId] : null;
			states[nodeId] = { nodeId, state: "not-run", ...recorded };
		}
	useProofStore.setState({ states, bareDone: Object.create(null) });
}

const LEFT_OUT_NAMES: Record<LeftOut, string> = {
	notes: "notes",
	checks: "checks",
	data: "other tool data",
};

const checksLimit = (proof: SharedProof) =>
	Object.keys(proof).length > 0
		? "Check results are what the sender had recorded. Nothing is run here."
		: "Checks are shown, but not run here.";

const elsewhereLimit = (parts: number) =>
	parts === 1
		? "1 part of this roadmap is kept in another file and is not shown."
		: `${parts} parts of this roadmap are kept in other files and are not shown.`;

/** What the "About this view" panel says about this one roadmap. */
export function limitsOf(opened: Opened): string[] {
	const nodes = [...useRoadmapStore.getState().nodeIndex.values()];
	const { host, left, proof, elsewhere, roadmap } = opened;
	const lines: [boolean, string][] = [
		[
			!host,
			"This is a copy from the moment it was shared. It does not update.",
		],
		[
			!!host,
			`This is the file as ${host} had it when you opened this page. It does not update by itself.`,
		],
		[true, "You can look around and open cards, but not change anything."],
		[nodes.some((n) => checkOf(n)), checksLimit(proof)],
		[
			left.length > 0,
			`The sender left out: ${left.map((part) => LEFT_OUT_NAMES[part]).join(", ")}.`,
		],
		[
			roadmap.nodes.length > 1,
			`This roadmap has ${roadmap.nodes.length} separate trees. Only the first is drawn.`,
		],
		[elsewhere > 0, elsewhereLimit(elsewhere)],
		[
			nodes.some((n) => /!\[[^\]]{0,300}\]\(/.test(n.notes ?? "")),
			"Pictures in notes appear as links.",
		],
	];
	return lines.filter(([applies]) => applies).map(([, line]) => line);
}
