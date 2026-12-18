// @vitest-environment node
// docs/demo is the built demo page, served by GitHub Pages. Pages builds docs/
// with Jekyll, which leaves out any file or folder whose name starts with one
// of _ . # ~, so such a name would 404 on the live page only. This reads the
// folder as committed; it does not run a build.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const DEMO_DIR = resolve(__dirname, "../../../../../docs/demo");
const JEKYLL_SKIPPED = /^[_.#~]/;

function listPaths(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		return entry.isDirectory() ? [path, ...listPaths(path)] : [path];
	});
}

describe("docs/demo as committed", () => {
	it("has no file or folder that Jekyll would leave out", () => {
		const skipped = listPaths(DEMO_DIR)
			.filter((path) => JEKYLL_SKIPPED.test(path.split(/[\\/]/).pop() ?? ""))
			.map((path) => relative(DEMO_DIR, path).replaceAll("\\", "/"));

		expect(skipped, `Jekyll would drop: ${skipped.join(", ")}`).toEqual([]);
	});

	it("has an index.html whose assets are all there", () => {
		const indexPath = join(DEMO_DIR, "index.html");
		expect(existsSync(indexPath), "docs/demo/index.html is missing").toBe(true);

		const html = readFileSync(indexPath, "utf8");
		const refs = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map(
			(match) => match[1],
		);
		expect(refs.length, "index.html references no assets").toBeGreaterThan(0);

		const missing = refs.filter((ref) => !existsSync(join(DEMO_DIR, ref)));
		expect(
			missing,
			`index.html references missing: ${missing.join(", ")}`,
		).toEqual([]);
	});
});
