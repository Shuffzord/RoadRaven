/**
 * Keep `<repo>/.roadraven/plans.roadmap.json` in step with the repo's plan
 * files. Plan files are only ever read.
 */
import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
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
	/** Look for changes until stop() is called. */
	watch(onWrite: (problems: PlanProblem[]) => void): { stop(): void };
}

function previousRoadmap(out: string): PlanRoadmap | null {
	try {
		const parsed = JSON.parse(readFileSync(out, "utf-8")) as PlanRoadmap;
		return Array.isArray(parsed.nodes) ? parsed : null;
	} catch {
		return null;
	}
}

/** What the tree shows, whatever order or extra fields a saver writes. */
function fingerprint(roadmap: PlanRoadmap | null): string {
	const walk = (nodes: PlanRoadmap["nodes"]): string =>
		nodes
			.map((n) => `${n.id}\t${n.status}\t${n.title}[${walk(n.children ?? [])}]`)
			.join("\n");
	return walk(roadmap?.nodes ?? []);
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
	let previous = previousRoadmap(out);
	let written = existsSync(out) ? readFileSync(out, "utf-8") : "";

	const lastGood = new Map<string, string>();

	const sync: PlanSync["sync"] = () => {
		const tooLarge: PlanProblem[] = [];
		const files = readPlanFiles(root, paths, tooLarge);
		const { roadmap, problems } = buildKeepingLastGood(
			`${basename(root)} plans`,
			readers,
			files,
			previous,
			lastGood,
		);
		problems.push(...tooLarge);
		const json = `${JSON.stringify(roadmap, null, "\t")}\n`;
		// Nothing to show and nothing shown yet: leave the folder as it is.
		if (written === "" && !roadmap.nodes[0].children?.length)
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

	const watch: PlanSync["watch"] = (onWrite) => {
		let last = stamp();
		let scanned = Date.now();
		let retryAt = 0;
		let timer: ReturnType<typeof setTimeout>;

		/** True when a plan file, a folder or the view itself changed. */
		const changed = (): boolean => {
			if (overwritten()) {
				written = "";
				return true;
			}
			// Now and then, look for files in folders not watched yet.
			if (Date.now() - scanned >= RESCAN_MS) {
				paths = findPlanFiles(root, readers);
				scanned = Date.now();
			} else if (stamp() === last) return false;
			else paths = findPlanFiles(root, readers);
			return stamp() !== last;
		};

		const tick = () => {
			if (Date.now() >= retryAt && changed()) {
				last = stamp();
				try {
					const result = sync();
					if (result.written) onWrite(result.problems);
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
