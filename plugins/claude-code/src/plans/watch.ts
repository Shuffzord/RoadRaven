/**
 * Keep `<repo>/.roadraven/plans.roadmap.json` in step with the repo's plan
 * files. Plan files are only ever read.
 */
import { createHash } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { buildKeepingLastGood, type PlanRoadmap } from "./build";
import { findPlanFiles, readPlanFiles } from "./files";
import { assertSafeOutput, writeInPlace } from "./output";
import type { PlanProblem, PlanReader } from "./types";

const POLL_MS = 100;
/** Thousands of files are looked at less often, to stay cheap while idle. */
const SLOWEST_POLL_MS = 500;
/** After a write that failed: a locked file or a full disk does not clear at once. */
const RETRY_MS = 5000;
const RESCAN_MS = 5000;
/** Longer than the app ignores changes after its own save. */
const HEAL_AFTER_MS = 1700;

export interface PlanSync {
	out: string;
	/** Read the plan files and rewrite the roadmap if it changed. */
	sync(): { written: boolean; files: number; problems: PlanProblem[] };
	/** Look for changes until stop(); calls back on a write or a new problem. */
	watch(onChange: (problems: PlanProblem[], written: boolean) => void): {
		stop(): void;
	};
}

function previousRoadmap(out: string): PlanRoadmap | null {
	try {
		const parsed = JSON.parse(readFileSync(out, "utf-8")) as PlanRoadmap;
		return Array.isArray(parsed.nodes) ? parsed : null;
	} catch {
		return null;
	}
}

/** A folder's real path, also when its last parts do not exist yet. */
const realDir = (dir: string): string =>
	existsSync(dir)
		? realpathSync(dir)
		: join(realDir(dirname(dir)), basename(dir));

/**
 * Which folder a view was made from, as seen from where the view is: stored in
 * it without naming any path, and unchanged when both move together.
 */
const sourceOf = (root: string, out: string) =>
	createHash("sha1")
		.update(relative(realDir(dirname(out)), realpathSync(root)))
		.digest("hex")
		.slice(0, 16);

const from = (roadmap: PlanRoadmap | null) =>
	roadmap?.nodes[0]?.metadata?.planSource;

/**
 * Everything the readers produce, in one fixed order. What the app adds when it
 * saves (revision, timestamps, its own key order) is left out.
 */
function fingerprint(roadmap: PlanRoadmap | null): string {
	const node = (n: PlanRoadmap["nodes"][number]): unknown[] => [
		n.id,
		n.title,
		n.status,
		n.type,
		n.notes,
		n.metadata?.key,
		n.metadata?.stableKey,
		n.metadata?.source,
		n.metadata?.planView,
		n.metadata?.planSource,
		(n.children ?? []).map(node),
	];
	return JSON.stringify([
		roadmap?.title,
		roadmap?.statusConfig?.map((s) => [s.id, s.label, s.category]),
		roadmap?.nodes.map(node),
	]);
}

/**
 * Only a missing or empty file, or a view this command made, is written over:
 * the path may hold a person's own roadmap, or with --out any file at all.
 */
function assertReplaceable(out: string): void {
	if (!existsSync(out) || readFileSync(out, "utf-8").trim() === "") return;
	if (previousRoadmap(out)?.nodes[0]?.metadata?.planView !== true)
		throw new Error(
			`${out} is not a view this command made: not replacing it. Move or delete it.`,
		);
}

const TASKS = new Set(["phase", "plan", "step", "gate"]);

/**
 * No plan file is at this path any more: deleted, or a link or folder is there
 * instead. One that merely cannot be reached now is not gone.
 */
function gone(path: string): boolean {
	try {
		return !lstatSync(path).isFile();
	} catch (err) {
		const { code } = err as NodeJS.ErrnoException;
		return code === "ENOENT" || code === "ENOTDIR";
	}
}

/** A view is only worth a folder once some tool's file holds a task. */
const hasTask = (nodes: PlanRoadmap["nodes"]): boolean =>
	nodes.some((n) => TASKS.has(n.type) || hasTask(n.children ?? []));

export function createPlanSync(
	root: string,
	readers: readonly PlanReader[],
	chosen?: string,
): PlanSync {
	const out = chosen ?? join(root, ".roadraven", "plans.roadmap.json");
	// A path the user named may be anywhere; the default one stays in the folder.
	const within = chosen ? null : root;
	assertSafeOutput(out, within);
	assertReplaceable(out);
	let paths = findPlanFiles(root, readers);
	const source = sourceOf(root, out);
	// Ids carry over only from a view of this folder: another's is not read.
	const found = previousRoadmap(out);
	let previous = from(found) === source ? found : null;
	/** Said once, when a shared --out is taken over from another folder. */
	let replaced: PlanProblem | undefined =
		from(found) && !previous
			? {
					path: out,
					message: `held "${found?.title}", the view of another folder; it now holds this one`,
					notice: true,
				}
			: undefined;
	let written = existsSync(out) ? readFileSync(out, "utf-8") : "";

	/** What this process last read of each file; never written anywhere. */
	const lastGood = new Map<string, string>();

	/** The plan files; one that cannot be read now keeps the text last read. */
	const readAll = () => {
		// A deleted file is forgotten: a new one by that name is a new file.
		for (const path of lastGood.keys())
			if (gone(join(root, path))) lastGood.delete(path);
		const unread: PlanProblem[] = [];
		// A folder that cannot be listed hides its files: ask after them too.
		const all = [...new Set([...paths, ...lastGood.keys()])].sort();
		const files = readPlanFiles(root, all, unread);
		for (const { path } of unread) {
			const text = lastGood.get(path);
			if (text !== undefined) files.push({ path, text });
		}
		return { files, unread };
	};

	const sync: PlanSync["sync"] = () => {
		const { files, unread } = readAll();
		const { roadmap, problems } = buildKeepingLastGood(
			`${basename(root)} plans`,
			readers,
			files,
			previous,
			lastGood,
			root,
		);
		problems.push(...unread);
		const [top] = roadmap.nodes;
		top.metadata = { ...top.metadata, planSource: source };
		const json = `${JSON.stringify(roadmap, null, "\t")}\n`;
		// Nothing to show and nothing shown yet: leave the folder as it is.
		if (written === "" && !hasTask(roadmap.nodes))
			return { written: false, files: 0, problems };
		if (json === written)
			return { written: false, files: paths.length, problems };
		assertSafeOutput(out, within);
		assertReplaceable(out);
		if (!existsSync(dirname(out))) {
			mkdirSync(dirname(out), { recursive: true });
			// The folder ignores itself, so the repo's git status stays clean.
			if (basename(dirname(out)) === ".roadraven")
				writeFileSync(join(dirname(out), ".gitignore"), "*\n");
		}
		writeInPlace(out, json);
		if (replaced) problems.push(replaced);
		replaced = undefined;
		written = json;
		previous = roadmap;
		return { written: true, files: paths.length, problems };
	};

	/** The output's mtime when it was last known to show the right tree. */
	let checked = 0;

	/** Another program left an older or edited tree in the output. */
	const overwritten = () => {
		let mtime: number;
		try {
			mtime = statSync(out).mtimeMs;
		} catch {
			return true;
		}
		if (mtime === checked || Date.now() - mtime < HEAL_AFTER_MS) return false;
		checked = mtime;
		const found = previousRoadmap(out);
		return !found || fingerprint(found) !== fingerprint(previous);
	};

	/** Changes when a plan file is edited, or a file appears or goes next to one. */
	const stamp = () => {
		const watched = new Set<string>([root]);
		for (const path of paths) {
			let p = join(root, path);
			while (p.length > root.length && !watched.has(p)) {
				watched.add(p);
				p = dirname(p);
			}
		}
		return [...watched]
			.map((p) => {
				try {
					const s = statSync(p);
					return `${p}:${s.mtimeMs}:${s.size}`;
				} catch {
					return `${p}:gone`;
				}
			})
			.join("\n");
	};

	const watch: PlanSync["watch"] = (onChange) => {
		let last = stamp();
		let scanned = Date.now();
		let retryAt = 0;
		let said = "";
		/** Looking for new files costs more in a large folder: do it less often. */
		let rescanMs = RESCAN_MS;
		let timer: ReturnType<typeof setTimeout>;

		/** True when a plan file, a folder or the view itself changed. */
		const changed = (): boolean => {
			if (written !== "" && overwritten()) {
				written = "";
				return true;
			}
			// Now and then, look for files in folders not watched yet.
			if (Date.now() - scanned >= rescanMs) {
				const started = Date.now();
				paths = findPlanFiles(root, readers);
				scanned = Date.now();
				rescanMs = Math.max(RESCAN_MS, 50 * (scanned - started));
			} else if (stamp() === last) return false;
			else paths = findPlanFiles(root, readers);
			return stamp() !== last;
		};

		const tick = () => {
			if (Date.now() >= retryAt && changed()) {
				last = stamp();
				try {
					const result = sync();
					const now = JSON.stringify(result.problems);
					if (result.written || now !== said)
						onChange(result.problems, result.written);
					said = now;
				} catch (err) {
					console.error(`could not update ${out}: ${String(err)}`);
					retryAt = Date.now() + RETRY_MS;
					last = "";
				}
			}
			const wait = Math.max(POLL_MS, paths.length / 10);
			timer = setTimeout(tick, Math.min(wait, SLOWEST_POLL_MS));
		};
		timer = setTimeout(tick, POLL_MS);
		return { stop: () => clearTimeout(timer) };
	};

	return { out, sync, watch };
}
