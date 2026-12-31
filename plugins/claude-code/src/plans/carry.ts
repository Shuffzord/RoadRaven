/**
 * A file that cannot be read now and has no text remembered (grown past the
 * size cap before this run): the nodes that came from it are taken from the
 * last view and put among the fresh ones. Only its own: what readable files
 * say is read again, and what they no longer say is gone.
 */
import type { PlanRoadmap, PlanRoadmapNode } from "./build";
import type { PlanNode, PlanStatus } from "./types";

export interface Carried {
	format: string;
	label: string;
	/** The format's group as last shown. */
	before: PlanNode[];
	lost: Set<string>;
	statuses: PlanStatus[];
}

const asRead = (node: PlanRoadmapNode): PlanNode => ({
	title: node.title,
	status: node.status,
	type: node.type,
	notes: node.notes,
	key: node.metadata?.key,
	stableKey: node.metadata?.stableKey,
	source: node.metadata?.source,
	children: node.children?.map(asRead),
});

const holdsLost = (node: PlanNode, lost: Set<string>): boolean =>
	lost.has(node.source ?? "") ||
	(node.children ?? []).some((c) => holdsLost(c, lost));

export function carriedOver(
	previous: PlanRoadmap | null,
	paths: string[],
): Carried[] {
	const lost = new Set(paths);
	const groups = previous?.nodes[0]?.children ?? [];
	return groups.flatMap((group) => {
		const format = group.metadata?.stableKey?.replace(/^format:/, "");
		const before = (group.children ?? []).map(asRead);
		if (!format || !before.some((n) => holdsLost(n, lost))) return [];
		const statuses = previous?.statusConfig ?? [];
		return [{ format, label: group.title, before, lost, statuses }];
	});
}

/** A fresh node, where it hangs, and the file it came from. */
interface Place {
	node: PlanNode;
	siblings: PlanNode[];
	source: string | undefined;
}

function places(nodes: PlanNode[], inherited?: string): Place[] {
	return nodes.flatMap((node) => {
		const source = node.source ?? inherited;
		return [
			{ node, siblings: nodes, source },
			...places(node.children ?? [], source),
		];
	});
}

/** The only one of `found`, so a guess is never made between two. */
const only = <T>(found: T[]): T | undefined =>
	found.length === 1 ? found[0] : undefined;

type Test = (p: Place) => boolean;

/** The ways a node from the last view is known again, surest first. */
function tests(old: PlanNode): { byId: Test[]; byPlace: Test[] } {
	const sameId: Test = (p) =>
		old.stableKey !== undefined && p.node.stableKey === old.stableKey;
	const sameFile: Test = (p) => p.source === old.source;
	return {
		byId: [(p) => sameId(p) && sameFile(p), sameId],
		byPlace: [
			(p) => sameFile(p) && p.node.title === old.title,
			(p) =>
				old.key !== undefined &&
				p.node.key === old.key &&
				p.node.type === old.type,
			(p) => sameFile(p) && p.node.type === old.type,
		],
	};
}

class Restore {
	private readonly used = new Set<PlanNode>();

	constructor(
		private readonly fresh: PlanNode[],
		private readonly lost: Set<string>,
		/** Ids of the statuses that only say nothing has happened yet. */
		private readonly open: Set<string>,
	) {}

	/** The fresh node standing for `old`: a sibling, else (`anywhere`) any. */
	private find(
		old: PlanNode,
		siblings: PlanNode[],
		anywhere: boolean,
	): Place | undefined {
		const free = (all: Place[]) => all.filter((p) => !this.used.has(p.node));
		const near = free(places(siblings).filter((p) => p.siblings === siblings));
		const far = anywhere ? free(places(this.fresh)) : [];
		const { byId, byPlace } = tests(old);
		for (const test of [...byId, ...byPlace]) {
			const found = only(near.filter(test));
			if (found) return found;
		}
		// Far from where it was, only an id or the same file's title will do.
		for (const test of [...byId, byPlace[0]]) {
			const found = only(far.filter(test));
			if (found) return found;
		}
		return undefined;
	}

	/** Move what was found under its old parent. */
	private place(found: Place, among: PlanNode[], at: number): void {
		if (found.siblings === among) return;
		found.siblings.splice(found.siblings.indexOf(found.node), 1);
		among.splice(at, 0, found.node);
	}

	/** The fresh node for `old`, claimed and moved under its old parent. */
	private claim(
		old: PlanNode,
		among: PlanNode[],
		at: number,
		anywhere: boolean,
	): PlanNode | undefined {
		const found = this.find(old, among, anywhere);
		if (!found) return undefined;
		this.used.add(found.node);
		this.place(found, among, at);
		return found.node;
	}

	/**
	 * Bring `after`, the fresh children of one node, in line with `before`, what
	 * it had. `kept`: that node itself came from an unread file.
	 */
	merge(before: PlanNode[], after: PlanNode[], kept: boolean): void {
		for (const [at, old] of before.entries())
			if (kept || holdsLost(old, this.lost)) this.one(old, after, at, kept);
	}

	private one(
		old: PlanNode,
		after: PlanNode[],
		at: number,
		kept: boolean,
	): void {
		const gone = this.lost.has(old.source ?? "");
		const found = this.claim(old, after, at, kept || gone);
		if (gone) this.restore(old, found, after, at);
		else if (found) this.descend(old, found, false);
		// A readable node no fresh file has is deleted; an unread one under it
		// still shows, one level up.
		else this.merge(old.children ?? [], after, false);
	}

	/**
	 * An unread file's node: its own words and the fresh children. A readable
	 * file that names it too sets the status, unless all it says is "open".
	 */
	private restore(
		old: PlanNode,
		found: PlanNode | undefined,
		among: PlanNode[],
		at: number,
	): void {
		const { children: _, ...own } = old;
		const node = found ?? { ...own };
		if (found)
			Object.assign(found, {
				...own,
				status: this.open.has(found.status) ? old.status : found.status,
			});
		else {
			this.used.add(node);
			among.splice(at, 0, node);
		}
		this.descend(old, node, true);
	}

	private descend(old: PlanNode, node: PlanNode, kept: boolean): void {
		const children = node.children ?? [];
		this.merge(old.children ?? [], children, kept);
		if (children.length > 0) node.children = children;
	}
}

/** The group's children: the fresh ones, with what the unread files held. */
export function restore(carried: Carried, fresh: PlanNode[]): PlanNode[] {
	const nodes = structuredClone(fresh);
	const open = carried.statuses
		.filter((s) => s.category === "open")
		.map((s) => s.id);
	const merged = new Restore(nodes, carried.lost, new Set(open));
	merged.merge(carried.before, nodes, false);
	return nodes;
}
