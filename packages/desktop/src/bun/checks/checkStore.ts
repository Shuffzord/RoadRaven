// <userData>/checks.json: what the user allowed, and the proofs
// (docs/node-proof.md, rules 1, 7 and 10). Only this app writes it.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { bunLogger } from "../logging";
import { renameWithRetry } from "../renameSync";
import { getUserDataDir } from "../settings";

const ProofSchema = z.object({
	/** The exact check it is for (checkKey). */
	check: z.string(),
	ok: z.boolean(),
	/** Set when the user marked the node done without a passing check. */
	accepted: z.boolean().optional(),
	/** Only the command was run: the node was done, the rest held before. */
	settled: z.boolean().optional(),
	commit: z.string(),
	at: z.string(),
	reason: z.string().optional(),
	changedFiles: z.array(z.string()).optional(),
	changedSince: z.string().optional(),
	/** The commit at which all of the check held, for as long as the node is done. */
	heldAt: z.string().optional(),
	exitCode: z.number().optional(),
	output: z.string().optional(),
	tries: z.number().optional(),
});
export type Proof = z.infer<typeof ProofSchema>;

const StoreSchema = z.object({
	/** By repository: its shared git folder. */
	projects: z.record(
		z.string(),
		z.object({
			// Absent until you allow something in this project.
			commands: z.array(z.string()).optional(),
			proofs: z.record(z.string(), ProofSchema),
		}),
	),
	/** The project folder picked for a roadmap kept outside it. */
	folders: z.record(z.string(), z.string()),
});
type Store = z.infer<typeof StoreSchema>;

const storePath = () => join(getUserDataDir(), "checks.json");

/** Nothing allowed and nothing proven when the file is missing or damaged. */
function load(): Store {
	try {
		return StoreSchema.parse(JSON.parse(readFileSync(storePath(), "utf-8")));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "ENOENT")
			bunLogger.warn`checks.json is unreadable, starting empty: ${String(err)}`;
		return { projects: {}, folders: {} };
	}
}

function save(store: Store): void {
	mkdirSync(getUserDataDir(), { recursive: true });
	const draft = `${storePath()}.tmp`;
	writeFileSync(draft, JSON.stringify(store, null, "\t"), { mode: 0o600 });
	chmodSync(draft, 0o600);
	renameWithRetry(draft, storePath());
}

const own = <T>(record: Record<string, T>, key: string): T | undefined =>
	Object.hasOwn(record, key) ? record[key] : undefined;

export const pickedFolder = (roadmap: string) => own(load().folders, roadmap);

export function saveFolder(roadmap: string, folder: string): void {
	const store = load();
	store.folders[roadmap] = folder;
	save(store);
}

/** A project's allowed commands; undefined while the project is not allowed. */
export const allowedCommands = (project: string) =>
	own(load().projects, project)?.commands;

export const proofsOf = (project: string): Record<string, Proof> =>
	own(load().projects, project)?.proofs ?? {};

export function allow(project: string, commands: string[]): void {
	const store = load();
	const entry = own(store.projects, project) ?? { proofs: {} };
	entry.commands = [...new Set([...(entry.commands ?? []), ...commands])];
	store.projects[project] = entry;
	save(store);
}

export function saveProof(project: string, nodeId: string, proof: Proof): void {
	const store = load();
	const entry = own(store.projects, project) ?? { proofs: {} };
	entry.proofs[nodeId] = proof;
	store.projects[project] = entry;
	save(store);
}
