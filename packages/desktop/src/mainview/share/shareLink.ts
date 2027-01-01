// A share link carries the whole roadmap behind the `#`, which a browser never
// sends to a server:
//   #v1. + base64url( 2 check bytes + brotli( the roadmap laid out as JSON ) )
// The layout is in layout.ts, the reading side in openLink.ts.
//
// People keep links, so this format is frozen once it is released. A new one
// gets a new prefix, and the reader of this one stays. linkFormat.test.ts holds
// links that have to keep opening.
import { checkOf } from "../../../../../packages/core/src/check";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import type { CheckState } from "../../../../../shared/checks";
import {
	LEFT_OUT,
	type LeftOut,
	type Parcel,
	PROOF_STATES,
	type SharedProof,
	toLayout,
} from "./layout";
import { readRoadmap, refuseTooBig, ShareProblem } from "./sharedRoadmap";

/** The viewer page (src/mainview/view), which GitHub Pages serves. */
export const VIEW_URL = "https://shuffzord.github.io/RoadRaven/view/";
/** No link above this many characters. */
export const MAX_LINK = 16_000;
/** Above this, some chat apps do not take the link in a message. */
export const CHAT_LINK = 2_000;

/**
 * The most bytes a link unpacks to: what brotli keeps in one block. Text of
 * this size is far over MAX_LINK.
 */
const MAX_TEXT = 262_144;
/** Brotli stores shorter texts in another way, so they end in spaces. */
const MIN_TEXT = 200;
export const PREFIX = "#v1.";

/** Brotli, as base64. No browser packs it, so the main process does. */
export type Pack = (text: string) => Promise<string>;

/** What the sender ticked; the titles, statuses, types and tree always go. */
export type ShareChoice = Record<LeftOut, boolean>;

const KEYS: Record<LeftOut, readonly (keyof RoadmapNode)[]> = {
	notes: ["notes"],
	checks: ["check"],
	data: ["metadata", "plugin", "subscribe", "createdAt", "updatedAt"],
	links: ["git"],
};

/** The metadata without the keys that held a card's link before `git` did. */
function withoutLegacyLink(
	metadata: RoadmapNode["metadata"],
): RoadmapNode["metadata"] {
	if (!metadata) return undefined;
	const { pr_url: _, pr: __, branch: ___, head: ____, ...rest } = metadata;
	return rest;
}

const isEmpty = (value: unknown) =>
	value === undefined ||
	value === "" ||
	(typeof value === "object" && Object.keys(value ?? {}).length === 0);

/** The branch and pull request, without what tools noted beside them. */
function plainLink(node: RoadmapNode): RoadmapNode["git"] {
	const { repo, branch, pr } = readGitLink(node) ?? {};
	return repo || branch || pr ? { repo, branch, pr } : undefined;
}

/** Whether tools noted more beside them, which goes with the tool data. */
const hasToolNotes = ({ git }: RoadmapNode) =>
	Object.keys(git ?? {}).some((key) => !["repo", "branch", "pr"].includes(key));

/** How many cards there are, and how many have each part that can be left out. */
export function countCards(
	nodes: RoadmapNode[],
): Record<LeftOut | "all", number> {
	const sum = { all: 0, notes: 0, checks: 0, data: 0, links: 0 };
	const visit = (node: RoadmapNode) => {
		sum.all++;
		const held = { ...node, git: readGitLink(node) };
		for (const part of LEFT_OUT)
			if (
				KEYS[part].some((key) => !isEmpty(held[key])) ||
				(part === "data" && hasToolNotes(node))
			)
				sum[part]++;
		node.children?.forEach(visit);
	};
	nodes.forEach(visit);
	return sum;
}

/** A link that only the metadata holds is a link too. */
const linkParts = (
	node: RoadmapNode,
	{ data, links }: ShareChoice,
): Pick<RoadmapNode, "git" | "metadata"> => ({
	git: data && links ? node.git : plainLink(node),
	metadata: links ? node.metadata : withoutLegacyLink(node.metadata),
});

/** The node to send; what it leaves out that was there goes into `left`. */
function trimNode(
	node: RoadmapNode,
	choice: ShareChoice,
	left: Set<LeftOut>,
): RoadmapNode {
	const sent = { ...node, check: checkOf(node), ...linkParts(node, choice) };
	if (!choice.data && hasToolNotes(node)) left.add("data");
	for (const part of LEFT_OUT) {
		if (choice[part]) continue;
		for (const key of KEYS[part]) {
			if (!isEmpty(sent[key])) left.add(part);
			delete sent[key];
		}
	}
	// A part in another file is only counted: its path is nobody else's business.
	delete sent.$ref;
	sent.children = node.children?.map((c) => trimNode(c, choice, left));
	return sent;
}

/** The cards that stand for a part in a file that is not loaded. */
const countElsewhere = (nodes: RoadmapNode[]): number =>
	nodes.reduce((sum, { $ref, children = [] }) => {
		const isElsewhere = $ref !== undefined && children.length === 0;
		return sum + Number(isElsewhere) + countElsewhere(children);
	}, 0);

/**
 * The results the sender has for the checks of these cards. The store may
 * still hold those of the roadmap that was open before. Only the result: a
 * reason or a command's output can hold anything.
 */
function recordedProof(
	nodes: RoadmapNode[],
	states: Record<string, CheckState>,
): SharedProof {
	const proof: SharedProof = {};
	const visit = (node: RoadmapNode) => {
		const known = checkOf(node) && Object.hasOwn(states, node.id);
		const { state, commit, at } = known ? states[node.id] : {};
		const recorded = PROOF_STATES.find((name) => name === state);
		if (recorded) proof[node.id] = { state: recorded, commit, at };
		node.children?.forEach(visit);
	};
	nodes.forEach(visit);
	return proof;
}

/** Every card with this id: a file can use one twice. */
const findNodes = (nodes: RoadmapNode[], id: string): RoadmapNode[] =>
	nodes.flatMap((node) => [
		...(node.id === id ? [node] : []),
		...findNodes(node.children ?? [], id),
	]);

/**
 * The branch as a roadmap of its own, or all of it without `branch`. Nothing
 * when no card has that id, or more than one: never more than was chosen.
 */
export function branchOf(
	doc: RoadmapSchema,
	branch?: string,
): RoadmapSchema | undefined {
	if (branch === undefined) return doc;
	const [node, another] = findNodes(doc.nodes, branch);
	if (!node || another) return undefined;
	return { ...doc, title: node.title, nodes: [node] };
}

/**
 * What goes into the link. `doc` has been through the schema, which drops the
 * keys it does not know: a linked file can bring any.
 */
function parcelOf(
	doc: RoadmapSchema,
	states: Record<string, CheckState>,
	choice: ShareChoice,
): Parcel {
	const left = new Set<LeftOut>();
	const nodes = doc.nodes.map((node) => trimNode(node, choice, left));
	const { revision: _, themeConfig, ...rest } = doc;
	if (!choice.data && !isEmpty(themeConfig)) left.add("data");
	return {
		roadmap: { ...rest, ...(choice.data && { themeConfig }), nodes },
		proof: recordedProof(nodes, states),
		left: LEFT_OUT.filter((part) => left.has(part)),
		elsewhere: countElsewhere(doc.nodes),
		part: false,
	};
}

/**
 * How many bytes `packed` unpacks to, or null when it is not as every link's
 * brotli is: a window of 512 KB (src/bun/rpc/shareRpc.ts) and one last block,
 * of MAX_TEXT bytes at most. Brotli says so in front (RFC 7932, 9.1 and 9.2).
 * The decoder itself has no limit: a link of a few bytes can ask for gigabytes.
 */
export function unpackedSize(packed: Uint8Array): number | null {
	const [first, ...next] = packed.subarray(0, 4);
	// 0101: the window. 1, 0: the last block, which is not empty.
	if ((first & 63) !== 0b010101 || first >> 6 > 2) return null;
	const bits = 16 + 4 * (first >> 6);
	const number = next.reduce((n, byte, i) => n | (byte << (8 * i)), 0);
	const size = (number & ((1 << bits) - 1)) + 1;
	return size <= MAX_TEXT ? size : null;
}

/** Two bytes that tell a link that was changed on the way from a good one. */
export function checkBytes(text: string): [number, number] {
	let sum = 0x811c9dc5;
	for (const byte of new TextEncoder().encode(text))
		sum = Math.imul(sum ^ byte, 0x01000193);
	return [(sum >>> 8) & 255, (sum ^ (sum >>> 16)) & 255];
}

/**
 * The `#…` part of a link around any layout text. Brotli stores a short text
 * that does not pack in another form, which the viewer refuses: some more
 * spaces, which JSON ignores, make it pack.
 */
export async function packText(
	pack: Pack,
	text: string,
	size = MIN_TEXT,
): Promise<string> {
	const padded = text.padEnd(size);
	const binary = atob(await pack(padded));
	const packedBytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
	if (unpackedSize(packedBytes) === null) {
		if (padded.length > text.length + MIN_TEXT * 4)
			throw new Error("the viewer would not open this brotli");
		return packText(pack, text, padded.length + MIN_TEXT);
	}
	const packed = btoa(String.fromCharCode(...checkBytes(padded)) + binary);
	const url = packed.replaceAll("+", "-").replaceAll("/", "_");
	return PREFIX + url.replace(/=+$/, "");
}

export interface MadeLink {
	/** Null when there can be none. */
	link: string | null;
	/** Infinity when the roadmap is so far over the limit that none is made. */
	length: number;
	/** Why the viewer would not show this roadmap, by address either. */
	problem?: string;
}

/** The same as a file, for a roadmap that is too big for a link. */
export function fileToSend(
	doc: RoadmapSchema,
	choice: ShareChoice,
	branch?: string,
): string | null {
	const scope = branchOf(doc, branch);
	if (!scope) return null;
	const { data } = RoadmapSchemaSchema.safeParse(scope);
	const { roadmap } = parcelOf(data ?? scope, {}, choice);
	return JSON.stringify(roadmap);
}

/**
 * The link for a roadmap, or for one branch of it, with the length it has or
 * would have.
 */
export async function makeShareLink(
	pack: Pack,
	doc: RoadmapSchema,
	states: Record<string, CheckState>,
	choice: ShareChoice,
	branch?: string,
): Promise<MadeLink> {
	const none = { link: null, length: Number.POSITIVE_INFINITY };
	const scope = branchOf(doc, branch);
	if (!scope)
		return { ...none, problem: "The card you chose is no longer in it." };
	const { data } = RoadmapSchemaSchema.safeParse(scope);
	const parcel = parcelOf(data ?? scope, states, choice);
	parcel.part = scope !== doc;
	try {
		refuseTooBig(JSON.stringify(parcel.roadmap));
		readRoadmap(parcel.roadmap);
	} catch (error) {
		if (!(error instanceof ShareProblem)) throw error;
		return { ...none, problem: error.message };
	}
	const text = toLayout(parcel, choice.data);
	if (new TextEncoder().encode(text).length > MAX_TEXT) return none;
	try {
		const link = VIEW_URL + (await packText(pack, text));
		const { length } = link;
		return { link: length <= MAX_LINK ? link : null, length };
	} catch {
		return { ...none, problem: "It could not be packed here." };
	}
}
