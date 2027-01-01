// The link that carries a whole roadmap: what goes in comes out, what was
// left out is not in it, and nothing hostile gets further than a message.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import type { CheckState } from "../../../../../shared/checks";
import {
	makeShareLink,
	packFragment,
	readFragment,
	type ShareChoice,
	VIEW_URL,
} from "../../../src/mainview/share/shareLink";

const SAMPLES = resolve(__dirname, "../../../../../samples");
const EVERYTHING: ShareChoice = { notes: true, checks: true, data: true };
const COMMIT = "4be1c0d4be1c0d4be1c0d4be1c0d4be1c0d4be1c";

const hashOf = (link: string) => new URL(link).hash;
const sample = (file: string): RoadmapSchema =>
	RoadmapSchemaSchema.parse(
		JSON.parse(readFileSync(resolve(SAMPLES, file), "utf8")),
	);

/** As the viewer is meant to have it: no $ref and no revision. */
function expected(doc: RoadmapSchema): unknown {
	const bare = ({ $ref: _, children, ...node }: RoadmapNode): unknown => ({
		...node,
		...(children && { children: children.map(bare) }),
	});
	const { revision: _, ...rest } = doc;
	return { ...rest, nodes: doc.nodes.map(bare) };
}

const DOC: RoadmapSchema = {
	version: "1.0",
	title: "Żółw & raven",
	nodes: [
		{
			id: "root",
			title: "Root",
			status: "completed",
			notes: "SECRET-NOTE",
			createdAt: "2026-01-01T00:00:00.000Z",
			metadata: {
				agent: "SECRET-DATA",
				pr_url: "https://github.com/a/b/pull/7",
			},
			check: { run: ["SECRET-COMMAND"] },
			children: [{ id: "child", title: "Child", status: "blocked" }],
		},
	],
};
const STATES: Record<string, CheckState> = {
	root: {
		nodeId: "root",
		state: "passed",
		commit: COMMIT,
		at: "2026-02-03T04:05:06.000Z",
		reason: "SECRET-REASON",
		output: "SECRET-OUTPUT",
	},
};

/** The text inside a link, as anyone who has it can read it. */
async function insideOf(link: string): Promise<string> {
	return JSON.stringify(await readFragment(hashOf(link)));
}

describe("a link made and opened again", () => {
	const files = readdirSync(SAMPLES).filter((f) => f.endsWith(".json"));
	it.each(files)("%s comes out as it went in", async (file) => {
		const doc = sample(file);
		// gsd-roadmap is over the limit for a link, not for the format.
		const hash = await packFragment(doc, {}, EVERYTHING);
		const read = await readFragment(hash, Number.POSITIVE_INFINITY);
		expect(read.roadmap).toEqual(expected(doc));
		expect(read.left).toEqual([]);
	});

	it("points at the viewer and carries the recorded check result", async () => {
		const made = await makeShareLink(DOC, STATES, EVERYTHING);
		expect(made.link?.startsWith(`${VIEW_URL}#`)).toBe(true);
		expect(made.length).toBe(made.link?.length);
		const read = await readFragment(hashOf(made.link as string));
		expect(read.proof).toEqual({
			root: { state: "passed", commit: COMMIT, at: STATES.root.at },
		});
		const text = JSON.stringify(read);
		expect(text).not.toContain("SECRET-REASON");
		expect(text).not.toContain("SECRET-OUTPUT");
	});

	const choices = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({
		notes: !!(n & 1),
		checks: !!(n & 2),
		data: !!(n & 4),
	}));
	it.each(choices)("what is not ticked is not in the link: %o", async (c) => {
		const { link } = await makeShareLink(DOC, STATES, c);
		const text = await insideOf(link as string);
		expect(text.includes("SECRET-NOTE")).toBe(c.notes);
		expect(text.includes("SECRET-COMMAND")).toBe(c.checks);
		expect(text.includes(COMMIT)).toBe(c.checks);
		expect(text.includes("SECRET-DATA")).toBe(c.data);
		expect(text.includes("2026-01-01")).toBe(c.data);
		const { left, roadmap } = await readFragment(hashOf(link as string));
		expect(left).toEqual(
			(["notes", "checks", "data"] as const).filter((k) => !c[k]),
		);
		expect(roadmap.nodes[0].children?.[0].title).toBe("Child");
	});

	it("holds nothing the boxes do not name", async () => {
		const doc = structuredClone(DOC);
		Object.assign(doc.nodes[0], {
			privateComment: "SECRET-KEY",
			git: {
				repo: "a/b",
				branch: "feat/x",
				pr: 3,
				head: "abcdef1",
				auto: { at: "2026-01-01T00:00:00Z", from: "SECRET-FROM", to: "b" },
			},
			children: [
				{
					id: "r",
					title: "R",
					status: "blocked",
					$ref: "/home/me/SECRET-PATH",
				},
				{ id: "f", title: "F", status: "blocked", check: "SECRET-FOREIGN" },
			],
		});
		const { link } = await makeShareLink(
			doc,
			{},
			{
				...EVERYTHING,
				data: false,
				notes: false,
			},
		);
		const hash = hashOf(link as string);
		const text = Buffer.from(hash.slice(4), "base64url");
		const { inflateRawSync } = await import("node:zlib");
		const inside = inflateRawSync(text).toString();
		for (const word of ["KEY", "FROM", "PATH", "FOREIGN", "NOTE", "DATA"])
			expect(inside).not.toContain(`SECRET-${word}`);
		const read = await readFragment(hash);
		expect(read.roadmap.nodes[0].git).toEqual({
			repo: "a/b",
			branch: "feat/x",
			pr: 3,
		});
		expect(read.elsewhere).toBe(1);
	});

	it("keeps a pull request link that only the metadata held", async () => {
		const { link } = await makeShareLink(
			DOC,
			{},
			{ ...EVERYTHING, data: false },
		);
		const { roadmap } = await readFragment(hashOf(link as string));
		expect(roadmap.nodes[0].git).toEqual({ repo: "a/b", pr: 7 });
	});

	it("does not say that something empty was left out", async () => {
		const node = { ...DOC.nodes[0].children?.[0], notes: "", metadata: {} };
		const doc = { version: "1.0", title: "T", nodes: [node] };
		const none = { notes: false, checks: false, data: false };
		const made = await makeShareLink(doc as RoadmapSchema, {}, none);
		const { left } = await readFragment(hashOf(made.link as string));
		expect(left).toEqual([]);
	});

	it("does not say that something was left out when there was nothing", async () => {
		const doc = {
			version: "1.0",
			title: "T",
			nodes: [DOC.nodes[0].children?.[0]],
		};
		const { link } = await makeShareLink(
			doc as RoadmapSchema,
			{},
			{
				notes: false,
				checks: false,
				data: false,
			},
		);
		expect((await readFragment(hashOf(link as string))).left).toEqual([]);
	});
});

describe("a roadmap that is too big for a link", () => {
	it("gives the length and no link", async () => {
		const made = await makeShareLink(
			sample("gsd-roadmap.json"),
			{},
			EVERYTHING,
		);
		expect(made.link).toBeNull();
		expect(made.length).toBeGreaterThan(16_000);
		// By address it would open.
		expect(made.problem).toBeUndefined();
	});

	it("refuses more cards than the page opens, however well they pack", async () => {
		const nodes = Array.from({ length: 3001 }, (_, i) => ({
			id: `n${i}`,
			title: "x",
			status: "blocked",
		}));
		const doc = { version: "1.0", title: "T", nodes };
		const made = await makeShareLink(doc, {}, EVERYTHING);
		expect(made.link).toBeNull();
		expect(made.problem).toMatch(/3,000 cards/);
		await expect(
			readFragment(await packFragment(doc, {}, EVERYTHING), 1e9),
		).rejects.toThrow(/3,000 cards/);
	});
});

/** A fragment around any text, as a stranger could make one. */
async function forge(text: string): Promise<string> {
	const packed = new Blob([text])
		.stream()
		.pipeThrough(new CompressionStream("deflate-raw"));
	const bytes = Buffer.from(await new Response(packed).arrayBuffer());
	return `#v1.${bytes.toString("base64url")}`;
}

describe("a link nobody should trust", () => {
	const refused = (hash: string) => expect(readFragment(hash)).rejects;

	it("says so when it is damaged, cut off or not ours", async () => {
		const good = hashOf(
			(await makeShareLink(DOC, {}, EVERYTHING)).link as string,
		);
		await refused("#hello").toThrow(/not a roadmap link/);
		await refused("#v1.").toThrow(/cut off or damaged/);
		await refused("#v1.@@@@").toThrow(/cut off or damaged/);
		await refused("#v1.AAAA").toThrow(/cut off or damaged/);
		await refused(good.slice(0, -20)).toThrow(/cut off or damaged/);
		await refused("#v2.AAAA").toThrow(/newer/);
		await refused(await forge("not json")).toThrow(/cut off or damaged/);
	});

	it("refuses a valid envelope around something that is no roadmap", async () => {
		for (const text of [
			"null",
			"[]",
			'{"roadmap":null}',
			'{"roadmap":{"version":"1.0","title":"T","nodes":[{"id":"a"}]}}',
			'{"roadmap":{"version":"1.0","title":"T","nodes":[]},"left":["all"]}',
		])
			await refused(await forge(text)).toThrow(/no valid roadmap/);
	});

	it("stops a small link that unpacks into something huge", async () => {
		const bomb = await forge(" ".repeat(11_000_000));
		expect(bomb.length).toBeLessThan(16_000);
		await refused(bomb).toThrow(/2 MB/);
	});

	it("refuses a fragment over the limit before it unpacks it", async () => {
		await refused(`#v1.${"A".repeat(16_001)}`).toThrow(/too long/);
	});

	it("refuses nesting that would overflow the page", async () => {
		const deep = (open: string, close: string, n: number) =>
			open.repeat(n) + close.repeat(n);
		const metadata = `{"a":${deep("[", "]", 100_000)}}`;
		const node = `{"id":"a","title":"A","status":"blocked","metadata":${metadata}}`;
		await refused(
			await forge(
				`{"roadmap":{"version":"1.0","title":"T","nodes":[${node}]}}`,
			),
		).toThrow(/nested too deeply/);
	});

	it("refuses a roadmap without cards, which the canvas takes for no file", async () => {
		const doc = { version: "1.0", title: "T", nodes: [] };
		await refused(await forge(JSON.stringify({ roadmap: doc }))).toThrow(
			/no cards/,
		);
		const made = await makeShareLink(doc, {}, EVERYTHING);
		expect(made.link).toBeNull();
		expect(made.problem).toMatch(/no cards/);
	});

	it("refuses lists that make every card slow", async () => {
		const entry = (_: unknown, i: number) => ({ id: `s${i}`, label: "s" });
		const many = Array.from({ length: 201 }, entry);
		for (const list of ["statusConfig", "typeConfig"]) {
			const roadmap = { ...DOC, [list]: many };
			await refused(await forge(JSON.stringify({ roadmap }))).toThrow(
				/200 statuses or types/,
			);
		}
	});

	it("never repeats a stranger's words in the page's own message", async () => {
		const nodes = [{ id: "a", title: "A", status: "Sign in at evil.example" }];
		const roadmap = { version: "1.0", title: "T", nodes };
		await refused(await forge(JSON.stringify({ roadmap }))).toThrow(
			/^(?!.*evil).*nodes\.0\.status/,
		);
	});

	it("never keeps a $ref, and counts what it stands for", async () => {
		const nodes = [
			{ id: "a", title: "A", status: "blocked", $ref: "../../etc/passwd" },
		];
		const read = await readFragment(
			await forge(
				JSON.stringify({ roadmap: { version: "1.0", title: "T", nodes } }),
			),
		);
		expect(JSON.stringify(read.roadmap)).not.toContain("passwd");
		expect(read.elsewhere).toBe(1);
	});
});
