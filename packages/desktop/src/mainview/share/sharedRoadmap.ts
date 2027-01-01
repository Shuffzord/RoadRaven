// What a stranger's roadmap has to pass before the viewer shows it, whether it
// came inside a link or from an address. Nothing in it is trusted.
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import {
	fromLayout,
	type LeftOut,
	ProofSchema,
	type SharedProof,
} from "./layout";

/** The most that is read from an address. */
const MAX_BYTES = 2_000_000;
/** More cards than this and a browser tab stops answering. */
const MAX_NODES = 3_000;
/** Every card looks its status and type up in these lists. */
const MAX_LIST = 200;
/** Characters in the name of a status, a type or a branch. */
const MAX_NAME = 250;
/** Levels of JSON, two for each level of cards. */
const MAX_DEPTH = 250;

/** Why a roadmap is not shown, in words for the person who opened the link. */
export class ShareProblem extends Error {}

export interface SharedRoadmap {
	roadmap: RoadmapSchema;
	proof: SharedProof;
	left: LeftOut[];
	/** How many cards stand for a part kept in another file. */
	elsewhere: number;
	/** The sender shared one branch of a larger roadmap. */
	part: boolean;
}

const notARoadmap = (detail = "") =>
	new ShareProblem(`There is no valid roadmap here.${detail}`);

const tooBig = () =>
	new ShareProblem(
		"This roadmap is larger than 2 MB, the most a shared roadmap can be.",
	);

/** For a roadmap on its way out: the viewer would not read more. */
export function refuseTooBig(json: string): void {
	if (new TextEncoder().encode(json).length > MAX_BYTES) throw tooBig();
}

/** All of a stream as text, given up as soon as it is over the limit. */
export async function readCapped(
	stream: ReadableStream<Uint8Array>,
): Promise<string> {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		size += value.byteLength;
		if (size > MAX_BYTES) {
			void reader.cancel().catch(() => undefined);
			throw tooBig();
		}
		text += decoder.decode(value, { stream: true });
	}
}

/** Walks without recursion, before anything that would recurse into it. */
function refuseTooDeep(value: unknown): void {
	const todo: [unknown, number][] = [[value, 0]];
	for (let next = todo.pop(); next; next = todo.pop()) {
		const [item, depth] = next;
		if (typeof item !== "object" || item === null) continue;
		if (depth > MAX_DEPTH)
			throw new ShareProblem("This roadmap is nested too deeply to show.");
		for (const child of Object.values(item)) todo.push([child, depth + 1]);
	}
}

const lengthOf = (list: unknown) => (Array.isArray(list) ? list.length : 0);
const fieldOf = (value: unknown, key: string): unknown =>
	(value as Record<string, unknown> | null | undefined)?.[key];

/** Before the schema reads it all: what would take too long to read or show. */
function refuseTooMany(doc: unknown): void {
	let cards = 0;
	const todo = [fieldOf(doc, "nodes")];
	for (let nodes = todo.pop(); nodes !== undefined; nodes = todo.pop()) {
		if (!Array.isArray(nodes)) continue;
		cards += nodes.length;
		todo.push(...nodes.map((n) => fieldOf(n, "children")).filter(Boolean));
	}
	if (cards > MAX_NODES)
		throw new ShareProblem(
			`This roadmap has ${cards.toLocaleString("en-US")} cards. A shared roadmap can have up to ${MAX_NODES.toLocaleString("en-US")} cards.`,
		);
	const lists = ["statusConfig", "typeConfig"].map((k) => fieldOf(doc, k));
	if (lists.some((list) => lengthOf(list) > MAX_LIST))
		throw new ShareProblem(
			`A shared roadmap can have up to ${MAX_LIST} statuses or types.`,
		);
}

/**
 * A status or type is written once and drawn on every card that has it, and a
 * branch on every card with the same id: a long name behind 3,000 cards takes
 * gigabytes to draw.
 */
function refuseLongNames({ statusConfig, typeConfig, nodes }: RoadmapSchema) {
	const names = new Set<string | undefined>();
	const visit = (node: RoadmapNode) => {
		names.add(node.status).add(node.type).add(readGitLink(node)?.branch);
		node.children?.forEach(visit);
	};
	nodes.forEach(visit);
	for (const entry of [...(statusConfig ?? []), ...(typeConfig ?? [])])
		for (const text of Object.values(entry)) names.add(String(text));
	for (const name of names)
		if (name && name.length > MAX_NAME)
			throw new ShareProblem(
				`The name of a status, type or branch can have up to ${MAX_NAME} characters in a shared roadmap.`,
			);
}

/** Takes every $ref off; answers how many cards stood for another file. */
function dropRefs(nodes: RoadmapNode[]): number {
	let elsewhere = 0;
	const visit = (node: RoadmapNode) => {
		if (node.$ref !== undefined && !node.children?.length) elsewhere++;
		delete node.$ref;
		node.children?.forEach(visit);
	};
	nodes.forEach(visit);
	return elsewhere;
}

/** A roadmap from anywhere: valid, of a size that can be shown, without $ref. */
export function readRoadmap(value: unknown): SharedRoadmap {
	refuseTooDeep(value);
	refuseTooMany(value);
	const parsed = RoadmapSchemaSchema.safeParse(value);
	if (!parsed.success) {
		// Where, and not what: the message could quote a stranger's own words.
		const at = parsed.error.issues[0].path.join(".");
		throw notARoadmap(at && ` The problem is at ${at}.`);
	}
	// The canvas would take it for "no file open" and offer to open one.
	if (parsed.data.nodes.length === 0)
		throw new ShareProblem("This roadmap has no cards yet.");
	refuseLongNames(parsed.data);
	const elsewhere = dropRefs(parsed.data.nodes);
	return { roadmap: parsed.data, proof: {}, left: [], elsewhere, part: false };
}

/** The same for what a link unpacked to. */
export function readParcel(value: unknown): SharedRoadmap {
	refuseTooDeep(value);
	const parcel = fromLayout(value);
	if (!parcel) throw notARoadmap();
	const shared = readRoadmap(parcel.roadmap);
	const proof = ProofSchema.safeParse(parcel.proof);
	if (!proof.success) throw notARoadmap();
	const { left, elsewhere, part } = parcel;
	return { ...shared, proof: proof.data, left, elsewhere, part };
}

export function parseJson(text: string, problem: ShareProblem): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw problem;
	}
}

/** The text of a roadmap file, from an address or from the visitor's disk. */
export const readRoadmapText = (text: string): SharedRoadmap =>
	readRoadmap(
		parseJson(
			text.replace(/^\uFEFF/, ""),
			notARoadmap(" The file is not JSON."),
		),
	);
