/** Turn the readers' results into a RoadRaven roadmap, keeping node ids. */

import { assignIds, type PreviousNode, shownTitle } from "./identity";
import { boundLines, hasLongLine } from "./text";
import type {
	PlanFile,
	PlanNode,
	PlanProblem,
	PlanReader,
	PlanStatus,
} from "./types";

export interface PlanRoadmapNode extends PreviousNode {
	status: string;
	type: string;
	notes?: string;
	children?: PlanRoadmapNode[];
}

export interface PlanRoadmap {
	version: "1.0";
	title: string;
	statusConfig: PlanStatus[];
	nodes: PlanRoadmapNode[];
}

const NOTES_LIMIT = 4000;
const OPEN: PlanStatus = {
	id: "not-started",
	label: "Not Started",
	category: "open",
};

const cleanStatusId = (id: string) =>
	id.replace(/[|,]/g, "/").trim() || OPEN.id;

const NOT_FINISHED = /cancel|dismiss|skip|drop|wont|won't|duplicate|obsolete/i;

/** A group's status from its children: all done, any started, else open. */
function rollUp(nodes: PlanNode[], statuses: Map<string, PlanStatus>): string {
	const of = nodes.map(
		(n) => statuses.get(cleanStatusId(n.status))?.category ?? "open",
	);
	// The tools' own words first; the built-in open status is only a fallback.
	const word = (category: string, fallback: string) =>
		[...statuses.values()].find(
			(s) => s.category === category && s !== OPEN && !NOT_FINISHED.test(s.id),
		)?.id ?? fallback;
	if (of.length === 0) return word("open", OPEN.id);
	if (of.every((c) => c === "done")) return word("done", "completed");
	const started = of.includes("done") || of.includes("active");
	return started ? word("active", "in-progress") : word("open", OPEN.id);
}

/** Each reader's files of this repo; a file belongs to the first reader that claims it. */
export function claimFiles(
	readers: readonly PlanReader[],
	paths: readonly string[],
): Map<PlanReader, string[]> {
	const claimed = new Map<PlanReader, string[]>();
	for (const path of [...paths].sort()) {
		const reader = readers.find((r) => r.matches(path));
		if (!reader) continue;
		const own = claimed.get(reader);
		if (own) own.push(path);
		else claimed.set(reader, [path]);
	}
	return claimed;
}

/** How the app and the next run know this tree is generated (desktop planView). */
const marked = (root: PlanRoadmapNode): PlanRoadmapNode => ({
	...root,
	metadata: { ...root.metadata, planView: true },
});

/** A format's files, for the nodes its reader gives no file of their own. */
const listed = (paths: string[]) =>
	paths.length > 3 ? `${paths.slice(0, 3).join(", ")}, …` : paths.join(", ");

interface Group {
	source: string;
	format: string;
	label: string;
	nodes: PlanNode[];
}

/** Run each reader on its files, collecting its statuses and problems. */
function readGroups(
	readers: readonly PlanReader[],
	files: PlanFile[],
	statuses: Map<string, PlanStatus>,
	problems: PlanProblem[],
): Group[] {
	const byPath = new Map(
		// One-line JSON has to arrive whole; every other format is read by lines.
		files.map((f) => [
			f.path,
			f.path.endsWith(".json") ? f : { ...f, text: boundLines(f.text) },
		]),
	);
	for (const f of files)
		if (!f.path.endsWith(".json") && hasLongLine(f.text))
			problems.push({
				path: f.path,
				message: "lines over 1,000 characters are cut",
				notice: true,
			});
	const claimed = claimFiles(readers, [...byPath.keys()]);
	const groups: Group[] = [];
	for (const reader of readers) {
		const paths = claimed.get(reader);
		if (!paths) continue;
		try {
			const result = reader.read(paths.flatMap((p) => byPath.get(p) ?? []));
			addStatuses(statuses, result.statuses);
			problems.push(...result.problems);
			const { format, label } = reader;
			if (result.nodes.length > 0)
				groups.push({
					format,
					label,
					nodes: result.nodes,
					source: listed(paths),
				});
		} catch (err) {
			problems.push({
				path: paths.join(", "),
				message: `${reader.format} reader failed: ${String(err)}`,
			});
		}
	}
	return groups;
}

function addStatuses(
	statuses: Map<string, PlanStatus>,
	found: PlanStatus[],
): void {
	for (const s of found) {
		const id = cleanStatusId(s.id);
		if (!statuses.has(id)) statuses.set(id, { ...s, id });
	}
}

const metadataOf = ({ key, stableKey }: PlanNode, source?: string) =>
	key === undefined && stableKey === undefined && source === undefined
		? undefined
		: { key, stableKey, source };

function emitter(
	ids: Map<PlanNode, string>,
	statuses: Map<string, PlanStatus>,
): (node: PlanNode) => PlanRoadmapNode {
	const emit = (node: PlanNode, inherited?: string): PlanRoadmapNode => {
		const source = node.source ?? inherited;
		const status = cleanStatusId(node.status);
		const notes = node.notes?.trim().slice(0, NOTES_LIMIT);
		const metadata = metadataOf(node, source);
		return {
			id: ids.get(node) as string,
			title: shownTitle(node.title),
			status: statuses.has(status) ? status : OPEN.id,
			type: node.type ?? "step",
			...(notes ? { notes } : {}),
			...(metadata ? { metadata } : {}),
			...(node.children?.length
				? { children: node.children.map((c) => emit(c, source)) }
				: {}),
		};
	};
	return emit;
}

/** A group node, with its rolled-up status added to the list if it is new. */
function groupNode(
	title: string,
	stableKey: string,
	children: PlanNode[],
	statuses: Map<string, PlanStatus>,
): PlanNode {
	const status = rollUp(children, statuses);
	if (!statuses.has(status))
		statuses.set(status, {
			id: status,
			label: "In Progress",
			category: "active",
		});
	return { title, status, type: "project", stableKey, children };
}

export function buildRoadmap(
	title: string,
	readers: readonly PlanReader[],
	files: PlanFile[],
	previous: PlanRoadmap | null = null,
): { roadmap: PlanRoadmap; problems: PlanProblem[] } {
	const statuses = new Map<string, PlanStatus>([[OPEN.id, OPEN]]);
	const problems: PlanProblem[] = [];
	const top = readGroups(readers, files, statuses, problems).map((g) => ({
		...groupNode(g.label, `format:${g.format}`, g.nodes, statuses),
		source: g.source,
	}));
	// One root: the app draws the first root node only.
	const root = groupNode(title, "plans", top, statuses);
	const emit = emitter(assignIds([root], previous?.nodes ?? []), statuses);
	return {
		roadmap: {
			version: "1.0",
			title,
			statusConfig: [...statuses.values()],
			nodes: [marked(emit(root))],
		},
		problems,
	};
}

/**
 * buildRoadmap for a repo being edited: a file that cannot be read right now
 * (conflict markers, a half-written save) keeps showing what it last said.
 * `lastGood` is the caller's memory between calls.
 */
export function buildKeepingLastGood(
	title: string,
	readers: readonly PlanReader[],
	files: PlanFile[],
	previous: PlanRoadmap | null,
	lastGood: Map<string, string>,
): ReturnType<typeof buildRoadmap> {
	const first = buildRoadmap(title, readers, files, previous);
	const broken = new Set(
		first.problems.filter((p) => !p.notice).map((p) => p.path),
	);
	for (const f of files) if (!broken.has(f.path)) lastGood.set(f.path, f.text);
	if (!files.some((f) => broken.has(f.path) && lastGood.has(f.path)))
		return first;
	const patched = files.map((f) =>
		broken.has(f.path) ? { ...f, text: lastGood.get(f.path) ?? f.text } : f,
	);
	const again = buildRoadmap(title, readers, patched, previous);
	return { roadmap: again.roadmap, problems: first.problems };
}
