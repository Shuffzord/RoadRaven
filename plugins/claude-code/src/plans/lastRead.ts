/**
 * THE RULE for a plan file that cannot be read now (over the size cap, not
 * permitted, or broken, such as by conflict markers): it is read as it was the
 * last time it could be, while RoadRaven runs and after a restart alike. Every other file is
 * read afresh. The readers then build one tree from those texts, so they, not a
 * merge of old and new trees, decide what exists, where it sits and what wins
 * when two files disagree. A file never read, or renamed while unreadable, is
 * left out and named in a problem line (one with conflict markers is instead
 * read as it stands).
 *
 * The texts are kept in RoadRaven's data folder, never in the project, so a
 * repository cannot put words there.
 */
import { createHash } from "node:crypto";
import {
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { getUserDataDir } from "../userData";
import type { TextMemory } from "./types";

const hash = (text: string) => createHash("sha1").update(text).digest("hex");

/** The map of last good texts, by path, backed by files. */
export class LastRead implements TextMemory {
	private readonly known = new Map<string, string>();
	private readonly dir: string;

	/**
	 * `project`: the folder whose files these are. Its real path names the
	 * copies, so a link to it finds them and another project never does.
	 */
	constructor(project: string) {
		const real = realpathSync(project);
		this.dir = join(getUserDataDir(), "plan-cache", hash(real));
	}

	get(path: string): string | undefined {
		const text = this.known.get(path) ?? this.load(path);
		if (text !== undefined) this.known.set(path, text);
		return text;
	}

	has(path: string): boolean {
		return this.get(path) !== undefined;
	}

	set(path: string, text: string): void {
		if (this.known.get(path) === text) return;
		this.known.set(path, text);
		try {
			mkdirSync(this.dir, { recursive: true, mode: 0o700 });
			writeFileSync(join(this.dir, hash(path)), text, { mode: 0o600 });
		} catch {
			// Without the copy, a restart leaves the file out while unreadable.
		}
	}

	/** Forget the files that are gone. */
	keepOnly(paths: string[]): void {
		const kept = new Set(paths.map(hash));
		for (const path of this.known.keys())
			if (!kept.has(hash(path))) this.known.delete(path);
		for (const name of this.stored())
			if (!kept.has(name)) rmSync(join(this.dir, name), { force: true });
	}

	private load(path: string): string | undefined {
		try {
			return readFileSync(join(this.dir, hash(path)), "utf-8");
		} catch {
			return undefined;
		}
	}

	private stored(): string[] {
		try {
			return readdirSync(this.dir);
		} catch {
			return [];
		}
	}
}
