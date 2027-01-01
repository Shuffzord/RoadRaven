// openCodeSkills.ts — puts RoadRaven's skills where OpenCode looks for them.
// (Claude Code gets the same files through its plugin.)
//
// The app keeps a record of the hash of every skill file it wrote. A file is
// only replaced while it still has that hash, or already holds the new text;
// one file that differs means the user edited the skill, or has their own by
// that name, and the whole skill is left alone.

import { createHash } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { McpInstallStep } from "../../../../shared/types";
import { renameWithRetry } from "./renameSync";

const SKILLS = ["orchestrate", "work-node"] as const;

/** Hash of each file the app wrote, by skill and path inside the skill. */
type SkillRecord = Record<string, Record<string, string>>;

function hash(content: Buffer): string {
	return createHash("sha256").update(content).digest("hex");
}

function readRecord(path: string): SkillRecord {
	try {
		return JSON.parse(readFileSync(path, "utf-8")) ?? {};
	} catch {
		return {};
	}
}

function writeAtomic(path: string, content: Buffer | string): void {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.roadraven-tmp`;
	writeFileSync(tmp, content);
	renameWithRetry(tmp, path);
}

/** Every file under `dir`, keyed by its path with forward slashes. */
function readTree(dir: string, prefix = ""): Map<string, Buffer> {
	const files = new Map<string, Buffer>();
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		const rel = prefix + entry.name;
		if (entry.isDirectory()) {
			for (const [k, v] of readTree(path, `${rel}/`)) files.set(k, v);
		} else files.set(rel, readFileSync(path));
	}
	return files;
}

/** True when `dir`, or anything on the way from it to `rel`, is a link. */
function hasLink(dir: string, rel: string): boolean {
	const parts = rel.split("/");
	return [
		dir,
		...parts.map((_, i) => join(dir, ...parts.slice(0, i + 1))),
	].some((path) =>
		lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink(),
	);
}

/** True when the skill in `dir` is not, or no longer, the one the app wrote. */
function isUsersOwn(
	dir: string,
	wanted: Map<string, Buffer>,
	written: Record<string, string>,
): boolean {
	return [...new Set([...wanted.keys(), ...Object.keys(written)])].some(
		(rel) => {
			if (hasLink(dir, rel)) return true;
			const path = join(dir, rel);
			if (!existsSync(path)) return false;
			const current = readFileSync(path);
			return (
				hash(current) !== written[rel] && !wanted.get(rel)?.equals(current)
			);
		},
	);
}

/**
 * Write the files that differ, then the record, then drop the files a newer
 * version no longer has. In this order a cut-off update is finished at the
 * next start; a file dropped before the record would look deleted by the user.
 */
function writeSkill(
	dir: string,
	wanted: Map<string, Buffer>,
	written: Record<string, string>,
	saveRecord: () => void,
): void {
	for (const [rel, content] of wanted) {
		const path = join(dir, rel);
		if (!existsSync(path) || !content.equals(readFileSync(path))) {
			writeAtomic(path, content);
		}
	}
	saveRecord();
	for (const rel of Object.keys(written)) {
		if (!wanted.has(rel)) rmSync(join(dir, rel), { force: true });
	}
}

function syncSkill(
	name: string,
	bundleDir: string,
	targetDir: string,
	recordPath: string,
	isRefresh: boolean,
): Pick<McpInstallStep, "status" | "detail"> {
	const dir = join(targetDir, name);
	const wanted = readTree(join(bundleDir, name));
	const record = readRecord(recordPath);
	const written = record[name] ?? {};
	if (isUsersOwn(dir, wanted, written)) {
		return {
			status: "skipped",
			detail: `${dir} was changed or is your own skill, so RoadRaven left it. To get RoadRaven's version, move that folder out of ${targetDir} and install again.`,
		};
	}
	const removed = Object.keys(written).some(
		(rel) => !existsSync(join(dir, rel)),
	);
	if (isRefresh && removed) {
		return { status: "skipped", detail: `Removed by the user: ${dir}` };
	}
	record[name] = Object.fromEntries(
		[...wanted].map(([rel, content]) => [rel, hash(content)]),
	);
	writeSkill(dir, wanted, written, () =>
		writeAtomic(recordPath, `${JSON.stringify(record, null, 2)}\n`),
	);
	return { status: "ok", detail: dir };
}

function syncSkills(
	names: readonly string[],
	bundleDir: string,
	targetDir: string,
	recordPath: string,
	isRefresh: boolean,
): McpInstallStep[] {
	return names.map((name) => {
		const step = {
			id: `skill-${name}`,
			label: `Install the '${name}' skill (OpenCode)`,
			host: "opencode",
		} as const;
		try {
			return {
				...step,
				...syncSkill(name, bundleDir, targetDir, recordPath, isRefresh),
			};
		} catch (e) {
			return { ...step, status: "error", detail: String(e) };
		}
	});
}

/** Setup Wizard: install the skills, or bring unedited ones up to date. */
export function installOpenCodeSkills(
	bundleDir: string,
	targetDir: string,
	recordPath: string,
): McpInstallStep[] {
	return syncSkills(SKILLS, bundleDir, targetDir, recordPath, false);
}

/**
 * App start: bring the skills the wizard installed up to date. One the wizard
 * never installed, or the user deleted since, is not put there.
 */
export function refreshOpenCodeSkills(
	bundleDir: string,
	targetDir: string,
	recordPath: string,
): McpInstallStep[] {
	const record = readRecord(recordPath);
	const installed = SKILLS.filter((name) => record[name]);
	return syncSkills(installed, bundleDir, targetDir, recordPath, true);
}
