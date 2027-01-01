// What a stranger's roadmap has to pass before the viewer shows it, whether it
// came inside a link or from an address. Nothing in it is trusted.
import { z } from "zod";
import {
	NodeIdSchema,
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";

/** The most a link may unpack to, and the most that is read from an address. */
const MAX_BYTES = 2_000_000;
/** More cards than this and a browser tab stops answering. */
const MAX_NODES = 3_000;
/** Every card looks its status and type up in these lists. */
const MAX_LIST = 200;
/** Levels of JSON, two for each level of cards. */
const MAX_DEPTH = 250;

/** Why a roadmap is not shown, in words for the person who opened the link. */
export class ShareProblem extends Error {}

/** What a sender can leave out. */
export const LEFT_OUT = ["notes", "checks", "data"] as const;
export type LeftOut = (typeof LEFT_OUT)[number];

const ProofSchema = z.record(
	NodeIdSchema,
	z.strictObject({
		state: z.enum(["passed", "failed", "stale", "accepted"]),
		commit: z
			.string()
			.regex(/^[0-9a-f]{7,64}$/)
			.optional(),
		at: z.iso.datetime().optional(),
	}),
);
/** The last check results the sender had, by node id. */
export type SharedProof = z.infer<typeof ProofSchema>;

/** What a link unpacks to. */
const EnvelopeSchema = z.strictObject({
	roadmap: z.unknown(),
	proof: ProofSchema.optional(),
	left: z.array(z.enum(LEFT_OUT)).optional(),
});

export interface SharedRoadmap {
	roadmap: RoadmapSchema;
	proof: SharedProof;
	left: LeftOut[];
	/** How many cards stand for a part kept in another file. */
	elsewhere: number;
}

const notARoadmap = (detail = "") =>
	new ShareProblem(`There is no valid roadmap here.${detail}`);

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
			throw new ShareProblem(
				"This roadmap is larger than 2 MB, the most a shared roadmap can be.",
			);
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
	const elsewhere = dropRefs(parsed.data.nodes);
	return { roadmap: parsed.data, proof: {}, left: [], elsewhere };
}

/** The same for what a link unpacked to. */
export function readEnvelope(value: unknown): SharedRoadmap {
	refuseTooDeep(value);
	const envelope = EnvelopeSchema.safeParse(value);
	if (!envelope.success) throw notARoadmap();
	const { roadmap, proof = {}, left = [] } = envelope.data;
	return { ...readRoadmap(roadmap), proof, left };
}

export function parseJson(text: string, problem: ShareProblem): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw problem;
	}
}
