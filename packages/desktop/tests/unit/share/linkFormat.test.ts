// People keep share links in chats and issues. These were made by the first
// version and have to open for ever. If a test here fails, do not write the
// fixture again: give the new format its own prefix and keep the old reader.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import type { CheckState } from "../../../../../shared/checks";
import { readFragment } from "../../../src/mainview/share/openLink";
import type { ShareChoice } from "../../../src/mainview/share/shareLink";
import { makeLink } from "../../helpers/shareLink";

interface Vector {
	name: string;
	choice: ShareChoice;
	branch?: string;
	link: string;
	/** A file in samples/, or the roadmap itself. */
	sample?: string;
	roadmap?: RoadmapSchema;
	states?: Record<string, CheckState>;
	/** What the viewer gets; for a sample, the sample tells. */
	opens?: unknown;
}

const read = (path: string) =>
	JSON.parse(readFileSync(join(__dirname, path), "utf8"));
const vectors: Vector[] = read("linkFormat.links.json");
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const hashOf = (link: string) => new URL(link).hash;

/** The text in a link, by a decoder that is not ours. */
const textIn = (link: string) =>
	brotliDecompressSync(
		Buffer.from(hashOf(link).slice(4), "base64url").subarray(2),
	).toString();

describe.each(vectors)("$name", (vector) => {
	const source = vector.sample
		? read(`../../../../../samples/${vector.sample}`)
		: vector.roadmap;

	it("opens as it did", async () => {
		const opened = await readFragment(hashOf(vector.link));
		if (vector.opens) return expect(plain(opened)).toEqual(vector.opens);
		const notes = (doc: RoadmapSchema) =>
			JSON.stringify(doc.nodes, ["title", "status", "notes", "children"]);
		expect(notes(opened.roadmap)).toBe(
			notes(RoadmapSchemaSchema.parse(source)),
		);
	});

	// Not the same characters: another version of brotli may pack tighter.
	it("is made with the same text in it", async () => {
		const { choice, branch, states = {} } = vector;
		const { link } = await makeLink(source, states, choice, branch);
		expect(textIn(link as string)).toBe(textIn(vector.link));
	});
});
