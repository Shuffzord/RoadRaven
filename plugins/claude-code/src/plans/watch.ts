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
const RESCAN_MS = 5000;
/** Longer than the app ignores changes after its own save. */
const HEAL_AFTER_MS = 1700;

export interface PlanSync {
	out: string;
	/** Is there a plan file to follow? Writes nothing. */
	found(): boolean;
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

export function createPlanSync(
	root: string,
	readers: readonly PlanReader[],
	chosen?: string,
): PlanSync {
	const out = chosen ?? join(root, ".roadraven", "plans.roadmap.json");
	// A path the user named may be anywhere; the default one stays in the folder.
	const within = chosen ? null : root;
	assertSafeOutput(out, within);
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
		if (json === written)
			return { written: false, files: paths.length, problems };
		assertSafeOutput(out, within);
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
		const timer = setInterval(() => {
			const due = Date.now() - scanned >= RESCAN_MS;
			const now = stamp();
			if (overwritten()) written = "";
			else if (now === last && !due) return;
			paths = findPlanFiles(root, readers);
			scanned = Date.now();
			last = stamp();
			try {
				const result = sync();
				if (result.written) onWrite(result.problems);
			} catch (err) {
				// The output is locked or the disk is full: try at the next change.
				console.error(`could not update ${out}: ${String(err)}`);
				last = "";
			}
		}, POLL_MS);
		return { stop: () => clearInterval(timer) };
	};

	return { out, found: () => paths.length > 0, sync, watch };
}
