// How a roadmap lies in a share link: one list per field instead of one object
// per card, statuses and types as positions in a table, empty fields left out.
// Cards are in reading order (a card, then what is under it). What a stranger's
// link puts here is checked twice: its shape below, then the roadmap it makes
// (sharedRoadmap.ts). The key names are part of the format, which is frozen: see shareLink.ts.
import { z } from "zod";
import { checkOf } from "../../../../../packages/core/src/check";
import {
	NodeIdSchema,
	type RoadmapNode,
	type RoadmapSchema,
} from "../../../../../packages/core/src/schema";

/** What a sender can leave out. */
export const LEFT_OUT = ["notes", "checks", "data", "links"] as const;
export type LeftOut = (typeof LEFT_OUT)[number];

/** The results worth sending; their order is part of the link format. */
export const PROOF_STATES = ["passed", "failed", "stale", "accepted"] as const;

export const ProofSchema = z.record(
	NodeIdSchema,
	z.strictObject({
		state: z.enum(PROOF_STATES),
		commit: z
			.string()
			.regex(/^[0-9a-f]{7,64}$/)
			.optional(),
		at: z.iso.datetime().optional(),
	}),
);
/** The last check results the sender had, by node id. */
export type SharedProof = z.infer<typeof ProofSchema>;

/** One entry for each card, 0 where it has none; the last zeros are left off. */
const column = <T extends z.ZodType>(item: T) =>
	z.array(z.union([z.literal(0), item])).optional();
const Index = z.number().int().min(0);

const LayoutSchema = z.strictObject({
	t: z.string(),
	/** version, when it is not 1.0 */
	v: z.string().optional(),
	/** statusConfig: id, label, category, color */
	S: z
		.array(
			z
				.array(z.union([z.string(), z.literal(0)]))
				.min(2)
				.max(4),
		)
		.optional(),
	/** typeConfig: id, label */
	T: z.array(z.tuple([z.string(), z.string()])).optional(),
	/** how many cards are right under each; -1 for an empty list */
	k: column(z.number().int().min(-1)),
	/** the statuses in use, and each card's position in them */
	s: z.array(z.string()),
	u: z.array(Index).optional(),
	/** the types in use, and each card's position in them, from 1 */
	y: z.array(z.string()).optional(),
	z: z.array(Index).optional(),
	n: z.array(z.string()),
	/** ids; 0 for an automatic one that nothing else names */
	i: column(z.string()),
	o: column(z.string()),
	h: column(z.record(z.string(), z.unknown())),
	/** the recorded result: state, commit, time */
	p: column(
		z
			.array(z.union([z.string(), Index]))
			.min(1)
			.max(3),
	),
	g: column(z.record(z.string(), z.unknown())),
	m: column(z.record(z.string(), z.unknown())),
	a: column(z.string()),
	d: column(z.string()),
	/** plugin and subscribe hold anything, so each is in a list of one */
	q: column(z.tuple([z.unknown()])),
	b: column(z.tuple([z.unknown()])),
	x: z.unknown().optional(),
	/** what the sender left out, as bits in the order of LEFT_OUT */
	l: Index.optional(),
	/** how many cards stand for a part in another file */
	e: Index.optional(),
	/** 1: this is one branch of a larger roadmap */
	w: z.literal(1).optional(),
});
type Layout = z.infer<typeof LayoutSchema>;

export interface Parcel {
	roadmap: RoadmapSchema;
	proof: SharedProof;
	left: LeftOut[];
	elsewhere: number;
	/** One branch of a larger roadmap, and not all of it. */
	part: boolean;
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
/** The id of the card at a position whose own id was left out. */
const plainId = (at: number) => `n${at + 1}`;

/** The automatic ids (UUIDs) that no text, check or link names. */
function sparedIds(nodes: RoadmapNode[]): Set<string> {
	const ids = nodes.map((node) => node.id);
	if (ids.some((id) => /^n\d+$/.test(id))) return new Set();
	const rest = nodes.map(({ id: _, children: __, ...node }) => node);
	const named = new Set(JSON.stringify(rest).match(UUID));
	const isUuid = (id: string) => id.replace(UUID, "") === "";
	return new Set(ids.filter((id) => isUuid(id) && !named.has(id)));
}

function inOrder(nodes: RoadmapNode[]): RoadmapNode[] {
	return nodes.flatMap((n) => [n, ...inOrder(n.children ?? [])]);
}

function trimmed<T>(list: (T | 0 | undefined)[]): (T | 0)[] | undefined {
	const filled = list.map((item) => item ?? 0);
	while (filled.at(-1) === 0) filled.pop();
	return filled.length > 0 ? filled : undefined;
}

const wrapped = (value: unknown): [unknown] | 0 =>
	value === undefined ? 0 : [value];

/** The parcel as JSON; `keepIds` also keeps the automatic ids. */
export function toLayout(
	{ roadmap, proof, left, elsewhere, part }: Parcel,
	keepIds: boolean,
): string {
	const nodes = inOrder(roadmap.nodes);
	const spared = keepIds ? new Set<string>() : sparedIds(nodes);
	const statuses = [...new Set(nodes.map((n) => n.status))];
	const types = [...new Set(nodes.flatMap((n) => n.type ?? []))];
	const field = <T>(read: (node: RoadmapNode) => T | 0 | undefined) =>
		trimmed(nodes.map(read));
	const result = (node: RoadmapNode) => {
		const known = checkOf(node) && proof[node.id];
		if (!known) return 0;
		const { state, commit, at } = known;
		return trimmed([PROOF_STATES.indexOf(state) + 1, commit, at]);
	};
	const layout: Layout = {
		t: roadmap.title,
		v: roadmap.version === "1.0" ? undefined : roadmap.version,
		S: roadmap.statusConfig?.map(({ id, label, category, color }) => [
			id,
			label,
			...(trimmed([category, color]) ?? []),
		]),
		T: roadmap.typeConfig?.map(({ id, label }) => [id, label]),
		k: field((n) => (n.children?.length === 0 ? -1 : n.children?.length)),
		s: statuses,
		u: field((n) => statuses.indexOf(n.status)),
		y: types.length > 0 ? types : undefined,
		z: field((n) => types.findIndex((type) => type === n.type) + 1),
		n: nodes.map((n) => n.title),
		i: field((n) => (spared.has(n.id) ? 0 : n.id)),
		o: field((n) => n.notes),
		h: field((n) => checkOf(n) as Record<string, unknown> | undefined),
		p: field(result) as Layout["p"],
		g: field((n) => n.git as Record<string, unknown> | undefined),
		m: field((n) => n.metadata),
		a: field((n) => n.createdAt),
		d: field((n) => n.updatedAt),
		q: field((n) => wrapped(n.plugin)),
		b: field((n) => wrapped(n.subscribe)),
		x: roadmap.themeConfig,
		l: left.reduce((l, k) => l | (1 << LEFT_OUT.indexOf(k)), 0) || undefined,
		e: elsewhere || undefined,
		w: part ? 1 : undefined,
	};
	return JSON.stringify(layout);
}

/** Joins the cards to a tree by how many are under each; null if they do not add up. */
function toTree(cards: RoadmapNode[], counts: number[]): RoadmapNode[] | null {
	const roots: RoadmapNode[] = [];
	const open = [{ into: roots, missing: Number.POSITIVE_INFINITY }];
	for (const [at, card] of cards.entries()) {
		while (open[open.length - 1].missing === 0) open.pop();
		const parent = open[open.length - 1];
		parent.missing--;
		parent.into.push(card);
		const count = counts[at];
		if (!count) continue;
		card.children = [];
		open.push({ into: card.children, missing: Math.max(0, count) });
	}
	const isWhole = open.slice(1).every(({ missing }) => missing === 0);
	return isWhole ? roots : null;
}

const without0 = <T>(value: T | 0 | undefined): T | undefined =>
	value === 0 ? undefined : value;

/** The fields that lie in a column as they are. */
const PLAIN = [
	["notes", "o"],
	["check", "h"],
	["git", "g"],
	["metadata", "m"],
	["createdAt", "a"],
	["updatedAt", "d"],
] as const;

/** The card at a position, without what it does not have. */
function cardAt(layout: Layout, at: number): RoadmapNode {
	const from = <T>(list: readonly (T | 0)[] | undefined) =>
		without0(list?.[at]);
	const status = layout.s[from(layout.u) ?? 0];
	const type = layout.y?.[(from(layout.z) ?? 0) - 1];
	const fields: [string, unknown][] = [
		["id", from(layout.i) ?? plainId(at)],
		["title", layout.n[at]],
		["status", status],
		["type", type],
		...PLAIN.map(([name, key]): [string, unknown] => [
			name,
			from<unknown>(layout[key]),
		]),
		["plugin", from(layout.q)?.[0]],
		["subscribe", from(layout.b)?.[0]],
	];
	const known = fields.filter(([, value]) => value !== undefined);
	return Object.fromEntries(known) as unknown as RoadmapNode;
}

function proofOf({ p }: Layout, cards: RoadmapNode[]): unknown {
	const results = (p ?? []).flatMap((result, at) => {
		if (result === 0 || !cards[at]) return [];
		const [state, commit, time] = result;
		const entry = {
			state: PROOF_STATES[Number(state) - 1],
			commit: without0(commit),
			at: without0(time),
		};
		return [[cards[at].id, entry]];
	});
	return Object.fromEntries(results);
}

/** A parcel whose roadmap and proof are still to be checked. */
type Unchecked = Pick<Parcel, "left" | "elsewhere" | "part"> & {
	roadmap: unknown;
	proof: unknown;
};

/** The parcel a layout describes; null when it describes none. */
export function fromLayout(value: unknown): Unchecked | null {
	const { data: layout } = LayoutSchema.safeParse(value);
	if (!layout) return null;
	const cards = layout.n.map((_, at) => cardAt(layout, at));
	const nodes = toTree(cards, layout.k ?? []);
	if (!nodes) return null;
	const statusConfig = layout.S?.map(([id, label, category, color]) => ({
		id,
		label,
		category: without0(category),
		color: without0(color),
	}));
	const typeConfig = layout.T?.map(([id, label]) => ({ id, label }));
	return {
		roadmap: {
			version: layout.v ?? "1.0",
			title: layout.t,
			...(statusConfig && { statusConfig }),
			...(typeConfig && { typeConfig }),
			...(layout.x !== undefined && { themeConfig: layout.x }),
			nodes,
		},
		proof: proofOf(layout, cards),
		left: LEFT_OUT.filter((_, i) => (layout.l ?? 0) & (1 << i)),
		elsewhere: layout.e ?? 0,
		part: layout.w === 1,
	};
}
