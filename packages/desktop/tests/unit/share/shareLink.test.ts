// The link that carries a whole roadmap: what goes in comes out, what was
// left out is not in it, and nothing hostile gets further than a message.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import type { CheckState } from "../../../../../shared/checks";
import { readFragment } from "../../../src/mainview/share/openLink";
import { readRoadmap } from "../../../src/mainview/share/sharedRoadmap";
import {
	fileToSend,
	type ShareChoice,
	VIEW_URL,
} from "../../../src/mainview/share/shareLink";
import { forge, makeLink } from "../../helpers/shareLink";

const SAMPLES = resolve(__dirname, "../../../../../samples");
const EVERYTHING: ShareChoice = {
	notes: true,
	checks: true,
	links: true,
	data: true,
};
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
	// gsd-roadmap with everything in it is over the limit; see below.
	const files = readdirSync(SAMPLES).filter((f) => /^(?!gsd).*\.json$/.test(f));
	it.each(files)("%s comes out as it went in", async (file) => {
		const doc = sample(file);
		const { link } = await makeLink(doc, {}, EVERYTHING);
		const read = await readFragment(hashOf(link as string));
		expect(read.roadmap).toEqual(expected(doc));
		expect(read.left).toEqual([]);
	});

	it("points at the viewer and carries the recorded check result", async () => {
		const made = await makeLink(DOC, STATES, EVERYTHING);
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

	const choices = Array.from({ length: 16 }, (_, n) => ({
		notes: !!(n & 1),
		checks: !!(n & 2),
		data: !!(n & 4),
		links: !!(n & 8),
	}));
	it.each(choices)("what is not ticked is not in the link: %o", async (c) => {
		const { link } = await makeLink(DOC, STATES, c);
		const text = await insideOf(link as string);
		expect(text.includes("SECRET-NOTE")).toBe(c.notes);
		expect(text.includes("SECRET-COMMAND")).toBe(c.checks);
		expect(text.includes(COMMIT)).toBe(c.checks);
		expect(text.includes("SECRET-DATA")).toBe(c.data);
		expect(text.includes("2026-01-01")).toBe(c.data);
		// The link is only in the metadata: a box for it, whatever holds it.
		expect(/a\/b|"pr"|pull/.test(text)).toBe(c.links);
		const { left, roadmap } = await readFragment(hashOf(link as string));
		expect(left).toEqual(
			(["notes", "checks", "data", "links"] as const).filter((k) => !c[k]),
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
		const { link } = await makeLink(
			doc,
			{},
			{
				...EVERYTHING,
				data: false,
				notes: false,
			},
		);
		const hash = hashOf(link as string);
		const bytes = Buffer.from(hash.slice(4), "base64url").subarray(2);
		const inside = brotliDecompressSync(bytes).toString();
		expect(inside).toContain("Root");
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
		const { link } = await makeLink(DOC, {}, { ...EVERYTHING, data: false });
		const { roadmap } = await readFragment(hashOf(link as string));
		expect(roadmap.nodes[0].git).toEqual({ repo: "a/b", pr: 7 });
	});

	it("does not say that something empty was left out", async () => {
		const node = { ...DOC.nodes[0].children?.[0], notes: "", metadata: {} };
		const doc = { version: "1.0", title: "T", nodes: [node] };
		const none = { notes: false, checks: false, links: false, data: false };
		const made = await makeLink(doc as RoadmapSchema, {}, none);
		const { left } = await readFragment(hashOf(made.link as string));
		expect(left).toEqual([]);
	});

	it("does not say that something was left out when there was nothing", async () => {
		const doc = {
			version: "1.0",
			title: "T",
			nodes: [DOC.nodes[0].children?.[0]],
		};
		const { link } = await makeLink(
			doc as RoadmapSchema,
			{},
			{
				notes: false,
				checks: false,
				links: false,
				data: false,
			},
		);
		expect((await readFragment(hashOf(link as string))).left).toEqual([]);
	});
});

describe("check results", () => {
	const none = { ...EVERYTHING, checks: false };

	it("never come from a roadmap that was open before", async () => {
		const states: Record<string, CheckState> = {
			...STATES,
			other: { nodeId: "other", state: "passed", commit: "f".repeat(40) },
			// The same id, on a card that has no check here.
			child: { nodeId: "child", state: "failed", commit: "e".repeat(40) },
		};
		const { link } = await makeLink(DOC, states, EVERYTHING);
		const { proof } = await readFragment(hashOf(link as string));
		expect(Object.keys(proof)).toEqual(["root"]);
	});

	it("stay out with the checks", async () => {
		const { link } = await makeLink(DOC, STATES, none);
		expect((await readFragment(hashOf(link as string))).proof).toEqual({});
	});
});

describe("one branch", () => {
	const all = { ...DOC, statusConfig: undefined };
	it("is the chosen card and what is under it, and says so", async () => {
		const { link } = await makeLink(DOC, STATES, EVERYTHING, "child");
		const read = await readFragment(hashOf(link as string));
		expect(read.roadmap.nodes).toEqual([DOC.nodes[0].children?.[0]]);
		expect(read.roadmap.title).toBe("Child");
		expect(read.part).toBe(true);
		expect(read.proof).toEqual({});
		expect(JSON.stringify(read)).not.toMatch(/SECRET|Root|raven/);
	});

	it("is nothing for a card that is gone or not the only one", async () => {
		const choice = EVERYTHING;
		expect((await makeLink(DOC, {}, choice, "gone")).link).toBeNull();
		expect(fileToSend(DOC, choice, "gone")).toBeNull();
		const twice = { ...DOC, nodes: [...DOC.nodes, ...DOC.nodes] };
		expect((await makeLink(twice, {}, choice, "root")).link).toBeNull();
	});

	it("stays the branch in a file, also when the roadmap is not valid", () => {
		const nodes = [{ id: "x", title: "X", status: "no-such-status" }];
		const doc = { ...DOC, nodes: [...DOC.nodes, ...nodes] };
		const json = fileToSend(doc, EVERYTHING, "x") as string;
		expect(JSON.parse(json).nodes).toHaveLength(1);
	});

	it("is not what a whole roadmap is called", async () => {
		const { link } = await makeLink(all, STATES, EVERYTHING);
		expect((await readFragment(hashOf(link as string))).part).toBe(false);
	});
});

describe("a file to send", () => {
	const none = { notes: false, checks: false, links: false, data: false };
	const text = (choice: ShareChoice, branch?: string) =>
		fileToSend(DOC, choice, branch) as string;

	it("holds what the link would hold, as a roadmap anyone can open", () => {
		expect(RoadmapSchemaSchema.parse(JSON.parse(text(EVERYTHING)))).toEqual(
			expected(DOC),
		);
		expect(text(none)).not.toContain("SECRET");
		expect(JSON.parse(text(none, "child")).nodes[0].title).toBe("Child");
	});
});

describe("small things that got lost", () => {
	const two = (extra: Partial<RoadmapNode>[]): RoadmapSchema => ({
		version: "1.0",
		title: "T",
		nodes: extra.map((e, i) => ({
			id: `c${i}`,
			title: "C",
			status: "blocked",
			...e,
		})),
	});
	const opened = async (doc: RoadmapSchema, choice = EVERYTHING) =>
		readFragment(hashOf((await makeLink(doc, {}, choice)).link as string));

	it("no type and an empty type stay two things", async () => {
		const doc = two([{}, { type: "" }, { type: "task" }]);
		expect((await opened(doc)).roadmap.nodes).toEqual(doc.nodes);
	});

	it("says so when it leaves out what tools noted beside a branch", async () => {
		const doc = two([{ git: { repo: "a/b", branch: "x", head: "abcdef1" } }]);
		const { left } = await opened(doc, { ...EVERYTHING, data: false });
		expect(left).toEqual(["data"]);
	});

	it("packs short text that brotli would rather store", async () => {
		let seed = 1;
		const random = () => {
			seed = (seed * 48271) % 2147483647;
			return String.fromCharCode(33 + (seed % 94));
		};
		for (let i = 0; i < 300; i++) {
			const notes = Array.from({ length: 100 + i }, random).join("");
			const doc = two([{ notes }]);
			expect((await opened(doc)).roadmap.nodes[0].notes).toBe(notes);
		}
	});
});

describe("automatic ids", () => {
	const A = "11111111-2222-4333-8444-555555555555";
	const B = "66666666-7777-4888-8999-aaaaaaaaaaaa";
	const doc = (notes: string): RoadmapSchema => ({
		version: "1.0",
		title: "T",
		nodes: [
			{ id: A, title: "A", status: "blocked", notes },
			{ id: B, title: "B", status: "blocked", check: { run: ["ls"] } },
		],
	});
	const states = { [B]: { nodeId: B, state: "passed" } } as const;
	const ids = async (d: RoadmapSchema, choice: ShareChoice) => {
		const { link } = await makeLink(d, states, choice);
		const read = await readFragment(hashOf(link as string));
		return [read.roadmap.nodes.map((n) => n.id), Object.keys(read.proof)];
	};
	const shared = { ...EVERYTHING, data: false };

	it("become positions, and a check keeps its result", async () => {
		expect(await ids(doc("x"), shared)).toEqual([["n1", "n2"], ["n2"]]);
	});

	it("stay when something names them, and with the tool data", async () => {
		expect(await ids(doc(`see ${B}`), shared)).toEqual([["n1", B], [B]]);
		expect(await ids(doc("x"), EVERYTHING)).toEqual([[A, B], [B]]);
	});

	it("stay when a card is already called like a position", async () => {
		const d = doc("x");
		d.nodes[0].id = "n2";
		expect(await ids(d, shared)).toEqual([["n2", B], [B]]);
	});
});

describe("a roadmap that is too big for a link", () => {
	it("is not one of 152 cards with their notes", async () => {
		const doc = sample("gsd-roadmap.json");
		const { link } = await makeLink(doc, {}, { ...EVERYTHING, data: false });
		const { roadmap } = await readFragment(hashOf(link as string));
		expect(roadmap.nodes[0].children?.map((n) => [n.title, n.notes])).toEqual(
			doc.nodes[0].children?.map((n) => [n.title, n.notes]),
		);
	});

	it("gives the length and no link", async () => {
		const made = await makeLink(
			sample("cfa-l1/topic-04-fsa.json"),
			{},
			EVERYTHING,
		);
		expect(made.link).toBeNull();
		expect(made.length).toBeGreaterThan(16_000);
		// By address it would open.
		expect(made.problem).toBeUndefined();
	});

	it("says so when not even a file of it would open", async () => {
		const doc = structuredClone(DOC);
		doc.nodes[0].notes = "ab ".repeat(700_000);
		const made = await makeLink(doc, {}, EVERYTHING);
		expect(made.problem).toMatch(/2 MB/);
	});

	it("refuses more cards than the page opens, however well they pack", async () => {
		const nodes = Array.from({ length: 3001 }, (_, i) => ({
			id: `n${i}`,
			title: "x",
			status: "blocked",
		}));
		const doc = { version: "1.0", title: "T", nodes };
		const made = await makeLink(doc, {}, EVERYTHING);
		expect(made.link).toBeNull();
		expect(made.problem).toMatch(/3,000 cards/);
	});
});

/** The least a layout needs: one card. */
const ONE = { t: "T", s: ["blocked"], n: ["A"] };

describe("a link nobody should trust", () => {
	const refused = (hash: string) => expect(readFragment(hash)).rejects;

	it("says so when it is damaged, cut off or not ours", async () => {
		const made = await makeLink(DOC, {}, EVERYTHING);
		const good = hashOf(made.link as string);
		await refused("#hello").toThrow(/not a roadmap link/);
		for (const bad of ["", "@@@@", "AAAA", "AAAAAAAA", "AAAAAAAAAAAA"])
			await refused(`#v1.${bad}`).toThrow(/cut off or damaged/);
		for (const less of [1, 3, 20, 100])
			await refused(good.slice(0, -less)).toThrow(/cut off or damaged/);
		await refused("#v2.AAAA").toThrow(/newer/);
		await refused(await forge("not json")).toThrow(/cut off or damaged/);
	});

	it("notices any one character that changed on the way", async () => {
		const made = await makeLink(DOC, {}, EVERYTHING);
		const good = hashOf(made.link as string);
		// The last characters may hold bits that nothing reads.
		for (let at = 4; at < good.length - 3; at += 7) {
			const other = good[at] === "x" ? "y" : "x";
			await refused(good.slice(0, at) + other + good.slice(at + 1)).toThrow(
				/cut off or damaged/,
			);
		}
	});

	it.each([
		"null",
		"[]",
		{ ...ONE, extra: 1 },
		{ ...ONE, s: [] },
		{ ...ONE, u: [1] },
		{ ...ONE, u: [-1] },
		{ ...ONE, k: [1] },
		{ ...ONE, k: [-2] },
		{ ...ONE, i: ["not an id"] },
		{ ...ONE, h: [{ run: [7] }] },
		{ ...ONE, h: [{ run: ["ls"] }], p: [[9]] },
		{ ...ONE, h: [{ run: ["ls"] }], p: [[1, "<b>"]] },
		{ ...ONE, S: [["a"]] },
	])("refuses a layout that makes no roadmap: %j", async (layout) => {
		await refused(await forge(layout)).toThrow(/no valid roadmap/);
	});

	it("reads the least there can be", async () => {
		const { roadmap } = await readFragment(await forge(ONE));
		expect(roadmap.nodes).toEqual([
			{ id: "n1", title: "A", status: "blocked" },
		]);
	});

	it.each([
		["our window", 19],
		["the largest window", 24],
	])("stops a small link that unpacks into something huge: %s", async (_name, window) => {
		const params = {
			[constants.BROTLI_PARAM_LGWIN]: window,
			[constants.BROTLI_PARAM_QUALITY]: 5,
		};
		const huge = brotliCompressSync(Buffer.alloc(200_000_000, " "), { params });
		const bomb = Buffer.concat([Buffer.from([0, 0]), huge]);
		const hash = `#v1.${bomb.toString("base64url")}`;
		expect(hash.length).toBeLessThan(16_000);
		const start = performance.now();
		await refused(hash).toThrow(/damaged/);
		expect(performance.now() - start).toBeLessThan(100);
	});

	it("refuses a fragment over the limit before it unpacks it", async () => {
		await refused(`#v1.${"A".repeat(16_001)}`).toThrow(/too long/);
	});

	it("refuses nesting that would overflow the page", async () => {
		const deep = `{"a":${"[".repeat(50_000)}${"]".repeat(50_000)}}`;
		const layout = `{"t":"T","s":["blocked"],"n":["A"],"m":[${deep}]}`;
		await refused(await forge(layout)).toThrow(/nested too deeply/);
		const chain = { ...ONE, n: Array(2000).fill("A"), k: Array(1999).fill(1) };
		await refused(await forge(chain)).toThrow(/nested too deeply/);
	});

	it("refuses a roadmap without cards, which the canvas takes for no file", async () => {
		await refused(await forge({ ...ONE, n: [] })).toThrow(/no cards/);
		const doc = { version: "1.0", title: "T", nodes: [] };
		const made = await makeLink(doc, {}, EVERYTHING);
		expect(made.link).toBeNull();
		expect(made.problem).toMatch(/no cards/);
	});

	it("refuses more cards, statuses or types than the page can show", async () => {
		const many = Array.from({ length: 201 }, (_, i) => [`s${i}`, "s"]);
		for (const list of ["S", "T"])
			await refused(await forge({ ...ONE, [list]: many })).toThrow(
				/200 statuses or types/,
			);
		const cards = { ...ONE, n: Array(3001).fill("A") };
		await refused(await forge(cards)).toThrow(/3,000 cards/);
	});

	it("refuses a long status or type, which every card would draw", async () => {
		const long = "x".repeat(251);
		const doc = { version: "1.0", title: "T" };
		const node = { id: "a", title: "A", status: "blocked" };
		const bad = [
			{ ...doc, nodes: [{ ...node, type: long }] },
			{ ...doc, nodes: [{ ...node, git: { branch: long } }] },
			{ ...doc, nodes: [{ ...node, metadata: { branch: long } }] },
			{ ...doc, nodes: [node], typeConfig: [{ id: "t", label: long }] },
			{
				...doc,
				nodes: [node],
				statusConfig: [{ id: "blocked", label: long, category: "open" }],
			},
		];
		for (const roadmap of bad)
			expect(() => readRoadmap(roadmap)).toThrow(/up to 250 characters/);
		await expect(
			readFragment(
				await forge({ t: "T", s: ["blocked"], y: [long], n: ["A"], z: [1] }),
			),
		).rejects.toThrow(/up to 250 characters/);
	});

	it("never repeats a stranger's words in the page's own message", async () => {
		const layout = { ...ONE, s: ["Sign in at evil.example"] };
		await refused(await forge(layout)).toThrow(/^(?!.*evil).*nodes\.0\.status/);
	});
});
