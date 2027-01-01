// What the address of this page asks to show, and putting it on the canvas.
import { checkOf } from "../../../../../packages/core/src/check";
import type { CheckState } from "../../../../../shared/checks";
import type { LeftOut, SharedProof } from "../share/layout";
import { readFragment } from "../share/openLink";
import {
	readCapped,
	readRoadmapText,
	type SharedRoadmap,
} from "../share/sharedRoadmap";
import { useFileViewStore } from "../store/fileViewStore";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";
import { foldedBelow } from "./readable";
import { fetchRoadmap } from "./roadmapAddress";

export interface Opened extends SharedRoadmap {
	/** The host it was read from, by address. */
	host?: string;
	/** It is a file that the visitor opened here. */
	isFile?: boolean;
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

/** A file the visitor picked or dropped; it is read here and sent nowhere. */
export async function openFile(file: File): Promise<Opened> {
	const text = await readCapped(file.stream());
	return { ...readRoadmapText(text), isFile: true };
}

/** The sender's results, for the cards that are open and have a check. */
function statesOf(proof: SharedProof): Record<string, CheckState> {
	const { nodeIndex } = useRoadmapStore.getState();
	// Ids come from a stranger: one named "constructor" must find nothing here.
	const states: Record<string, CheckState> = Object.create(null);
	for (const [nodeId, node] of nodeIndex)
		if (checkOf(node)) {
			const recorded = Object.hasOwn(proof, nodeId) ? proof[nodeId] : null;
			states[nodeId] = { nodeId, state: "not-run", ...recorded };
		}
	return states;
}

/** Puts it into the stores the canvas and the side panel read. */
export function showShared({ roadmap, proof }: SharedRoadmap): void {
	useRoadmapStore.getState().loadSchema(roadmap, null);
	// ViewApp opens more, as far as it can be read.
	useFileViewStore.getState().collapseAll(foldedBelow(1, roadmap.nodes));
	// Left to right puts the cards of a level below each other.
	const isUpright = window.innerHeight > window.innerWidth;
	useRoadmapStore.getState().setLayout(isUpright ? "LR" : "TB");
	const states = statesOf(proof);
	useProofStore.setState({ states, bareDone: Object.create(null) });
}

const LEFT_OUT_NAMES: Record<LeftOut, string> = {
	notes: "notes",
	checks: "checks",
	data: "other tool data",
	links: "branch and pull request links",
};

const checksLimit = (proof: SharedProof) =>
	Object.keys(proof).length > 0
		? "Check results are what the sender had recorded. Nothing is run here."
		: "Checks are shown, but not run here.";

const elsewhereLimit = (parts: number) =>
	parts === 1
		? "1 part of this roadmap is kept in another file and is not shown."
		: `${parts} parts of this roadmap are kept in other files and are not shown.`;

function originOf({ host, isFile }: Opened): string {
	if (isFile) return "This is the file you opened. It stays in this tab.";
	if (host)
		return `This is the file as ${host} had it when you opened this page. It does not update by itself.`;
	return "This is a copy from the moment it was shared. It does not update.";
}

/** What the "About this view" panel says about this one roadmap. */
export function limitsOf(opened: Opened): string[] {
	const nodes = [...useRoadmapStore.getState().nodeIndex.values()];
	const { left, proof, elsewhere, roadmap } = opened;
	const lines: [boolean, string][] = [
		[true, originOf(opened)],
		[opened.part, "This is one part of a larger roadmap."],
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
