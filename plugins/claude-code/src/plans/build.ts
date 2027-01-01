/** Turn the readers' results into a RoadRaven roadmap, keeping node ids. */

import { assignIds, type PreviousNode, shownTitle } from "./identity";
import { boundLines, hasLongLine } from "./text";
import type {
	PlanFile,
	PlanNode,
	PlanProblem,
	PlanReader,
	PlanStatus,
	TextMemory,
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

/** What a group is called when no tool's status says it: id, label, category. */
const DONE: PlanStatus = {
	id: "completed",
	label: "Completed",
	category: "done",
};
const ACTIVE: PlanStatus = {
	id: "in-progress",
	label: "In Progress",
	category: "active",
};

/** A group's status from its children: all done, any started, else open. */
function rollUp(
	nodes: PlanNode[],
	statuses: Map<string, PlanStatus>,
): PlanStatus {
	const of = nodes.map(
		(n) => statuses.get(cleanStatusId(n.status))?.category ?? "open",
	);
	// The tools' own words first; the built-in ones are only a fallback.
	const word = (fallback: PlanStatus) =>
		[...statuses.values()].find(
			(s) =>
				s.category === fallback.category &&
				s !== OPEN &&
				!NOT_FINISHED.test(s.id),
		) ?? fallback;
	if (of.length === 0) return word(OPEN);
	if (of.every((c) => c === "done")) return word(DONE);
	const started = of.includes("done") || of.includes("active");
	return word(started ? ACTIVE : OPEN);
}

/** The files a reader claims by what the files say; the first to claim one has it. */
function claimedByText(
	readers: readonly PlanReader[],
	files: PlanFile[],
	root?: string,
): Map<string, PlanReader> {
	const said = new Map<string, PlanReader>();
	for (const reader of readers)
		for (const path of reader.claims?.(files, root) ?? [])
			if (!said.has(path)) said.set(path, reader);
	return said;
}

/**
 * Each reader's files of this repo; a file belongs to the first reader that
 * claims it, by what the files say before by its name.
 */
export function claimFiles(
	readers: readonly PlanReader[],
	files: ReadonlyMap<string, PlanFile>,
	root?: string,
): Map<PlanReader, string[]> {
	const paths = [...files.keys()].sort();
	const all = paths.flatMap((p) => files.get(p) ?? []);
	const said = claimedByText(readers, all, root);
	const claimed = new Map<PlanReader, string[]>();
	for (const path of paths) {
		const reader = said.get(path) ?? readers.find((r) => r.matches(path));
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
	root?: string,
): Group[] {
	// One-line JSON has to arrive whole, and so has a TOML value, which is one
	// line however long; every other format is read by lines.
	const whole = (path: string) => /\.(json|toml)$/.test(path);
	const byPath = new Map(
		files.map((f) => [
			f.path,
			whole(f.path) ? f : { ...f, text: boundLines(f.text) },
		]),
	);
	for (const f of files)
		if (!whole(f.path) && hasLongLine(f.text))
			problems.push({
				path: f.path,
				message: "lines over 1,000 characters are cut",
				notice: true,
			});
	const claimed = claimFiles(readers, byPath, root);
	const groups: Group[] = [];
	for (const reader of readers) {
		const paths = claimed.get(reader);
		if (!paths) continue;
		try {
			const result = reader.read(
				paths.flatMap((p) => byPath.get(p) ?? []),
				root,
			);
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
	// A fallback the list lacks goes in under its own name and category.
	if (!statuses.has(status.id)) statuses.set(status.id, status);
	return { title, status: status.id, type: "project", stableKey, children };
}

export function buildRoadmap(
	title: string,
	readers: readonly PlanReader[],
	files: PlanFile[],
	previous: PlanRoadmap | null = null,
	/** The folder the files' paths are in, for the readers that ask. */
	folder?: string,
): { roadmap: PlanRoadmap; problems: PlanProblem[] } {
	const statuses = new Map<string, PlanStatus>([[OPEN.id, OPEN]]);
	const problems: PlanProblem[] = [];
	const groups = readGroups(readers, files, statuses, problems, folder);
	const top = groups.map((g) => ({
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

const FENCE = /^\s*(```|~~~)/;
const CONFLICT = [/^<{7}( |\r?$)/, /^={7}\r?$/, /^>{7}( |\r?$)/];

/** Unresolved merge markers, all three in order and outside code blocks. */
function hasConflict(text: string): boolean {
	let found = 0;
	let fenced = false;
	for (const line of text.split("\n")) {
		if (found === 0 && FENCE.test(line)) fenced = !fenced;
		else if (!fenced && CONFLICT[found].test(line)) found++;
		if (found === CONFLICT.length) return true;
	}
	return false;
}

/** Markdown still reads with markers in it, unless they are in its front matter. */
function readsAsItStands({ path, text }: PlanFile): boolean {
	if (!path.endsWith(".md")) return false;
	const lines = text.split(/\r?\n/);
	// What it starts with, markers and blank lines aside.
	const [first, second] = lines.filter(
		(l) => l.trim() !== "" && !CONFLICT.some((marker) => marker.test(l)),
	);
	// A rule alone is not front matter: that has a key under it.
	if (first !== "---" || !/^[\w-]+:/.test(second ?? "")) return true;
	const open = lines.indexOf("---");
	const end = lines.indexOf("---", open + 1);
	const marker = lines.findIndex((line) => CONFLICT[0].test(line));
	return end >= 0 && end < marker;
}

/** JSON caught half written, or emptied: not all of them are reported. */
function isUnparsedJson({ path, text }: PlanFile): boolean {
	if (!path.endsWith(".json")) return false;
	try {
		JSON.parse(text);
		return false;
	} catch {
		return true;
	}
}

/** What the command says of a conflicted file, and what was done with it. */
function conflictProblem(path: string, done: string): PlanProblem {
	const message = `has merge conflict markers: ${done}`;
	return { path, message, notice: true };
}

/**
 * A conflicted file with nothing remembered of it: read as it stands if that
 * can be done honestly, and left out if not.
 */
function unremembered(file: PlanFile, problems: PlanProblem[]): PlanFile[] {
	const stands = readsAsItStands(file);
	const done = stands ? "read as it stands" : "left out";
	problems.push(conflictProblem(file.path, done));
	return stands ? [file] : [];
}

/**
 * The files a parser would take at their word but should not: one in conflict,
 * or JSON that does not parse. Each is swapped for its last good text; JSON
 * with none is left to its reader.
 */
function restoreDamaged(files: PlanFile[], lastGood: TextMemory) {
	const problems: PlanProblem[] = [];
	const damaged = new Set<string>();
	const restored = files.flatMap((file) => {
		const conflicted = hasConflict(file.text);
		if (!conflicted && !isUnparsedJson(file)) return [file];
		damaged.add(file.path);
		const text = lastGood.get(file.path);
		if (text === undefined)
			return conflicted ? unremembered(file, problems) : [file];
		problems.push(
			conflicted
				? conflictProblem(file.path, "showing what was last read")
				: {
						path: file.path,
						message: "not valid JSON: showing what was last read",
						notice: true,
					},
		);
		return [{ ...file, text }];
	});
	return { restored, damaged, problems };
}

/**
 * buildRoadmap for a repo being edited: a file that cannot be read right now
 * (conflict markers, a half-written save) is read as it last was.
 * `lastGood` is the caller's memory between calls.
 */
export function buildKeepingLastGood(
	title: string,
	readers: readonly PlanReader[],
	files: PlanFile[],
	previous: PlanRoadmap | null,
	lastGood: TextMemory,
	root?: string,
): ReturnType<typeof buildRoadmap> {
	const { restored, damaged, problems } = restoreDamaged(files, lastGood);
	const first = buildRoadmap(title, readers, restored, previous, root);
	problems.push(...first.problems);
	const broken = new Set(
		first.problems.filter((p) => !p.notice).map((p) => p.path),
	);
	for (const f of restored)
		if (!broken.has(f.path) && !damaged.has(f.path))
			lastGood.set(f.path, f.text);
	if (!restored.some((f) => broken.has(f.path) && lastGood.has(f.path)))
		return { roadmap: first.roadmap, problems };
	const patched = restored.map((f) =>
		broken.has(f.path) ? { ...f, text: lastGood.get(f.path) ?? f.text } : f,
	);
	const again = buildRoadmap(title, readers, patched, previous, root);
	return { roadmap: again.roadmap, problems };
}
