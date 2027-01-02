import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, sep, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildRoadmap, claimFiles } from "../../src/plans/build";
import { findPlanFiles, readPlanFiles } from "../../src/plans/files";
import { readers } from "../../src/plans/readers";
import {
	bmadReaderOn,
	bmadReader as reader,
	spelled,
	within,
} from "../../src/plans/readers/bmad";
import type { PlanFile, PlanNode } from "../../src/plans/types";
import answers from "./fixtures/bmad/tool.json";

/**
 * The trees under fixtures/bmad were made with BMad Method 7.3.0 installed;
 * fixtures/bmad/README.md says how each was made. What is expected here is
 * what the tool's own `tickets.py status` says of each tree, kept as it
 * answered in fixtures/bmad/tool.json.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "fixtures/bmad");
/** The tree of a real run of the tool, which is also the sample. */
const SAMPLE = join(HERE, "../../../../samples/fixtures/plans/bmad");

const rootOf = (name: string) =>
	name === "sample" ? SAMPLE : join(FIXTURES, name);
const filesOf = (root: string, by = [reader]) =>
	readPlanFiles(root, findPlanFiles(root, by));
const read = (name: string) => reader.read(filesOf(rootOf(name)));

/** One row of the tool's answer: a container, a ticket, or its refusal. */
interface Row {
	kind: string;
	slug?: string;
	title?: string;
	status?: string;
	tracker_status?: string;
	state?: string;
	path?: string[];
	error?: string;
}
const TOOL: Record<string, Row[]> = answers;
const toolRows = (name: string, kind: string) =>
	TOOL[name].filter((row) => row.kind === kind && row.slug !== "backlog");

interface Card {
	path: string[];
	node: PlanNode;
}
const cards = (nodes: PlanNode[], path: string[] = []): Card[] =>
	nodes.flatMap((node) => [
		{ path, node },
		...cards(node.children ?? [], [...path, node.stableKey ?? ""]),
	]);

/** Tickets as "the folders above | title | status", in the order shown. */
const tickets = (nodes: PlanNode[]) =>
	cards(nodes)
		.filter(({ node }) => node.type === "plan")
		.map(
			({ path, node }) => `${path.join("/")} | ${node.title} | ${node.status}`,
		);

/** The tool's tickets the same way: the tracker's state, else the status, else the state it derives. */
const toolTickets = (name: string) =>
	toolRows(name, "ticket").map(
		(row) =>
			`${row.path?.join("/")} | ${row.title} | ${row.tracker_status || row.status || row.state}`,
	);

/** Containers as "folder path | title", and the status of each by that path. */
const containers = (nodes: PlanNode[]) =>
	cards(nodes).filter(
		({ node }) => node.type !== "plan" && node.stableKey !== "backlog",
	);
const containerRows = (nodes: PlanNode[]) =>
	containers(nodes).map(
		({ path, node }) =>
			`${[...path, node.stableKey].join("/")} | ${node.title}`,
	);
const toolContainers = (name: string) =>
	toolRows(name, "container").map(
		(row) => `${[...(row.path ?? []), row.slug].join("/")} | ${row.title}`,
	);

/** The cards as indented lines, "title [status]". */
const outline = (nodes: PlanNode[], depth = 0): string[] =>
	nodes.flatMap((n) => [
		`${"  ".repeat(depth)}${n.title} [${n.status}]`,
		...outline(n.children ?? [], depth + 1),
	]);

const find = (nodes: PlanNode[], title: string) =>
	cards(nodes).find(({ node }) => node.title === title)?.node;

const refused = Object.keys(TOOL).filter(
	(name) => TOOL[name][0].kind === "error",
);
const accepted = Object.keys(TOOL).filter((name) => !refused.includes(name));

describe("BMad 7 ticket trees the tool accepts", () => {
	it.each(
		accepted,
	)("%s: the tool's tickets, each once, in its order", (name) => {
		const { nodes } = read(name);
		expect(tickets(nodes)).toEqual(toolTickets(name));
	});

	it.each(accepted)("%s: the tool's containers, in its order", (name) => {
		const { nodes } = read(name);
		expect(containerRows(nodes)).toEqual(toolContainers(name));
		const shown = new Map(
			containers(nodes).map(({ node }) => [node.stableKey, node.status]),
		);
		// A status the container's own file names is shown as it is.
		for (const row of toolRows(name, "container"))
			if (row.status) expect(shown.get(row.slug), row.slug).toBe(row.status);
	});

	it("shows the tree of a real run as `tickets.py status` lists it", () => {
		const { nodes, problems } = read("sample");
		expect(problems).toEqual([]);
		// Accounts and the backlog name no status: what they show is our rule, below.
		expect(outline(nodes)).toEqual([
			"Shoppers buy a bike online [in-progress]",
			"  Catalogue [done]",
			"    Browse bikes [done]",
			"    Filter by size [done]",
			"  Checkout [in-progress]",
			"    Basket [done]",
			"    Card payments [built]",
			"    Receipt email [blocked]",
			"  Accounts [planned]",
			"    Email sign in [planned]",
			"    Order history [planned]",
			"Backlog [planned]",
			"  Size filter finds no bike when the size is typed in lower case [backlog]",
			"  Can the shop take Apple Pay through the same card provider [planned]",
		]);
	});

	it("names each ticket as the tool does, and the file to open", () => {
		const { nodes } = read("sample");
		const ticket = (title: string) => {
			const { key, stableKey, source } = find(nodes, title) ?? {};
			return { key, stableKey, source };
		};
		const epics = "_bmad-output/initiative-bike-shop/tickets";
		expect(ticket("Card payments")).toEqual({
			key: "2.2",
			stableKey: "epic-checkout/2",
			source: `${epics}/epic-checkout/tickets/story-card-payments.md`,
		});
		// No leaf file yet: the entry is a row of tickets.toml.
		expect(ticket("Order history")).toEqual({
			key: "3.2",
			stableKey: "epic-accounts/2",
			source: `${epics}/epic-accounts/tickets/tickets.toml`,
		});
		expect(
			ticket("Can the shop take Apple Pay through the same card provider"),
		).toEqual({
			key: "2",
			stableKey: "backlog/2",
			source: "_bmad-output/backlog/tickets.toml",
		});
	});

	it("says what a ticket is, what it waits for and why it is blocked", () => {
		const { nodes } = read("sample");
		expect(find(nodes, "Order history")?.notes).toBe(
			[
				"Story 3.2",
				"A signed-in shopper opens the account and sees the orders paid before, each with its bikes and total.",
				"Verify: Sign in after a paid test order: the order shows with its bikes and total.",
				"Depends on: Email sign in, 2.2",
			].join("\n\n"),
		);
		expect(find(nodes, "Receipt email")?.notes).toContain(
			"Blocked since 2027-01-01: Waiting for the shop owner to open the email account and hand over its key",
		);
		expect(find(nodes, "Checkout")?.notes).toContain(
			"Depends on: Catalogue (the bike list with prices)",
		);
	});

	it("maps every word the tool uses to the category of the state it derives", () => {
		const { nodes, statuses } = read("a3-mid-sprint");
		const category = (id: string) =>
			statuses.find((s) => s.id === id)?.category;
		const used = [
			...new Set(cards(nodes).map(({ node }) => node.status)),
		].sort();
		expect(used.map((id) => `${id}: ${category(id)}`)).toEqual([
			"backlog: open",
			"blocked: waiting",
			"built: waiting",
			"done: done",
			"draft: open",
			"dropped: done",
			"in-progress: active",
			"in-review: waiting",
			"planned: open",
			"ready-for-dev: open",
		]);
	});

	it("takes the tracker's state over the result file's status", () => {
		const { nodes } = read("a6-tracker");
		// The tool: status built, tracker_status in-progress, state in-progress.
		expect(find(nodes, "Canned replies")?.status).toBe("in-progress");
	});

	it("gives a container that names no status one from its cards (our rule, not the tool's)", () => {
		const status = (name: string, title: string) =>
			find(read(name).nodes, title)?.status;
		// Nothing refined yet, and a folder its parent lists but has not made.
		expect(status("a2-fresh-initiative", "Bike shop online")).toBe("planned");
		expect(status("s2-sibling-initiative", "Payments")).toBe("planned");
		// Its two tickets are done and under way.
		expect(status("a7-program", "Search")).toBe("in-progress");
		expect(status("a7-program", "Orders ship themselves")).toBe("planned");
	});

	it("reads a child initiative kept beside its parent once, under the parent", () => {
		const { nodes } = read("s2-sibling-initiative");
		expect(outline(nodes)).toEqual([
			"Shop [in-progress]",
			"  Checkout [planned]",
			"    Cart total [planned]",
			"  Payments [planned]",
		]);
	});

	it("reads the plan where the team's config keeps it", () => {
		const { nodes } = read("s4-custom-output-folder");
		expect(find(nodes, "Print a return label")?.source).toBe(
			"docs/plan/epic-returns/tickets/tickets.toml",
		);
		expect(find(nodes, "Label shows the wrong address")?.source).toBe(
			"docs/plan/backlog/tickets.toml",
		);
	});

	it("says what the tool notes and still reads", () => {
		const said = (name: string) =>
			read(name).problems.map((p) => `${p.path}: ${p.message} ${p.notice}`);
		const tickets = "_bmad-output/epic-returns/tickets";
		expect(said("p07-result-names-nothing")).toEqual([
			`${tickets}/story-ghost-result.md: ticket 9 names no entry or leaf file in its folder; skipped true`,
		]);
		expect(said("p09-result-unknown-status")).toEqual([
			`${tickets}/story-a-result.md: status 'shipped' is not one of draft, ready-for-dev, in-progress, in-review, built, done, blocked, dropped; the ticket reads as blocked until the plan is fixed true`,
		]);
	});

	it("reads a migrated project's tree and nothing of its BMad 6 files", () => {
		const { nodes, problems } = read("c8-migrated-from-v6");
		expect(problems).toEqual([]);
		const sources = cards(nodes).map(({ node }) => node.source ?? "");
		expect(sources.filter((s) => /archive-v6|backup/.test(s))).toEqual([]);
	});
});

describe("BMad trees the tool refuses", () => {
	const given = refused.filter((name) => !name.startsWith("a8-"));

	it.each(given)("%s: no cards, and the tool's reason", (name) => {
		const { nodes, problems } = read(name);
		expect(nodes).toEqual([]);
		expect(problems).toHaveLength(1);
		const [{ path, message, notice }] = problems;
		expect(TOOL[name][0].error).toMatch(
			new RegExp(`${message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
		);
		expect(filesOf(rootOf(name)).map((f) => f.path)).toContain(path);
		expect(notice).toBeUndefined();
	});

	it("shows no cards for a BMad 6 project, and says once how to convert it", () => {
		const { nodes, problems } = read("a8-upgraded-from-v6-not-migrated");
		expect(nodes).toEqual([]);
		expect(problems).toEqual([
			{
				path: "_bmad-output/implementation-artifacts/sprint-status.yaml",
				message:
					"is a BMad 6 plan file. RoadRaven reads the ticket tree of BMad 7: run `bmad migrate` in BMad to convert this plan.",
				notice: true,
			},
		]);
	});
});

describe("BMad files among the other readers", () => {
	const groups = (root: string) => {
		const { roadmap, problems } = buildRoadmap(
			"t",
			readers,
			filesOf(root, [...readers]),
		);
		return { roadmap, problems, titles: outline(roadmap.nodes).slice(1) };
	};

	it("keeps the ticket tree's files from being read as checklists", () => {
		// story-*-plan.md is a name the checklist reader takes, and these hold checkboxes.
		const { titles } = groups(rootOf("c8-migrated-from-v6"));
		expect(titles.filter((line) => /^ {2}\S/.test(line))).toEqual([
			"  BMAD [in-progress]",
		]);
		expect(titles.filter((line) => line.includes("Browse bikes"))).toEqual([
			"        Browse bikes [done]",
		]);
	});

	it("claims the tree's files by their place, whatever a leaf is called", () => {
		const tickets = "_bmad-output/initiative-shop/tickets/epic-cart/tickets";
		for (const path of [
			`${tickets}/tickets.toml`,
			`${tickets}/story-roadmap-page.md`,
			`${tickets}/story-roadmap-page-result.md`,
			`${tickets}/todo.md`,
			"_bmad-output/backlog/tickets.toml",
			"_bmad-output/backlog/plan.md",
			"_bmad-output/epic-cart/epic-cart.md",
			"_bmad/custom/config.user.toml",
		])
			expect(reader.matches(path), path).toBe(true);
		for (const path of [
			"_bmad/method/scripts/tickets.py",
			"_bmad-output/planning-artifacts/prd.md",
			"_bmad-output/implementation-artifacts/2-1-basket.md",
			".v6-v7-migration-backup-20261228-0900/_bmad-output/implementation-artifacts/sprint-status.yaml",
			"_bmad-output/initiative-shop/archive-v6/sprint-status.yaml",
			"docs/stories/1.2.story.md",
			"TODO.md",
		])
			expect(reader.matches(path), path).toBe(false);
	});

	it("reads an entry whose description is one line of over 1,000 characters", () => {
		const { roadmap, problems } = groups(rootOf("s3-long-description"));
		expect(problems).toEqual([]);
		expect(outline(roadmap.nodes)).toContain(
			"      Print a return label [planned]",
		);
	});

	it("finds a program's tickets when the project is two folders down", () => {
		const dir = mkdtempSync(join(tmpdir(), "bmad-deep-"));
		try {
			const shop = join(dir, "apps/shop");
			const from = join(rootOf("a7-program"), "_bmad-output");
			cpSync(from, join(shop, "_bmad-output"), { recursive: true });
			// The installer's config, which says where this project keeps its plan.
			const config = join(
				rootOf("s4-custom-output-folder"),
				"_bmad/config.toml",
			);
			cpSync(config, join(shop, "_bmad/config.toml"));
			const found = tickets(reader.read(filesOf(dir)).nodes);
			expect(found.map((row) => row.replace(/^.* \| (.*) \|/, "$1 |"))).toEqual(
				toolTickets("a7-program").map((row) =>
					row.replace(/^.* \| (.*) \|/, "$1 |"),
				),
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("BMad files that are not a project's plan", () => {
	const all = (files: PlanFile[]) => {
		const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1));
		const { roadmap, problems } = buildRoadmap("t", readers, sorted);
		return { problems, lines: outline(roadmap.nodes) };
	};
	const CHECKLIST = "# Login work\n\n- [x] Design the form\n- [ ] Ship it\n";

	it("leaves out fixture, template and example folders, as the other readers do", () => {
		const dir = mkdtempSync(join(tmpdir(), "bmad-copies-"));
		try {
			for (const under of [
				"tests/fixtures/bmad",
				"samples/fixtures/plans/bmad",
				"examples/shop",
				"docs/templates/shop",
			])
				cpSync(SAMPLE, join(dir, under), { recursive: true });
			expect(findPlanFiles(dir, [reader])).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("leaves a checklist in an epic-named folder of no BMad project to the checklist reader", () => {
		const { lines } = all([
			{ path: "docs/epic-login/epic-login.md", text: CHECKLIST },
			{ path: "docs/epic-login/tickets/todo.md", text: CHECKLIST },
		]);
		expect(lines).toContain(
			"    docs/epic-login/tickets/todo.md [in-progress]",
		);
		expect(lines.filter((line) => line.includes("BMAD"))).toEqual([]);
	});

	it("keeps every file of a ticket folder where the config names another plan folder", () => {
		// Not under `_bmad-output/`, so only the project's config says this is BMad's tree.
		const { lines } = all([
			...filesOf(rootOf("s4-custom-output-folder"), [...readers]),
			{ path: "docs/plan/epic-returns/tickets/todo.md", text: CHECKLIST },
		]);
		expect(lines.filter((line) => /^ {2}\S/.test(line))).toEqual([
			"  BMAD [planned]",
		]);
	});

	it("never follows an output folder out of the folder being read", () => {
		const epic = "---\ntype: epic\ntitle: Out\n---\n";
		const config = (output: string) => ({
			path: "shop/_bmad/config.toml",
			text: `[core]\noutput_folder = "${output}"\n`,
		});
		const plan = { path: "plans/epic-out/epic-out.md", text: epic };
		// `shop/../plans` is inside; one more step up is not.
		expect(outline(reader.read([plan, config("../plans")]).nodes)).toEqual([
			"Out [planned]",
		]);
		expect(reader.read([plan, config("../../plans")]).nodes).toEqual([]);
		expect(reader.read([plan, config("/plans")]).nodes).toEqual([]);
	});

	it("names a config file it cannot read, as the tool refuses the project", () => {
		const { nodes, problems } = reader.read([
			{ path: "_bmad/config.toml", text: "[core\n" },
			{ path: "epic-a/epic-a.md", text: "---\ntype: epic\n---\n" },
		]);
		expect(nodes).toEqual([]);
		expect(problems).toEqual([
			{ path: "_bmad/config.toml", message: "is not valid TOML" },
		]);
	});
});

describe("BMad files written to break the reader", () => {
	const EPIC = {
		path: "_bmad-output/epic-e/epic-e.md",
		text: "---\ntype: epic\ntitle: E\n---\n",
	};
	const entries = (rows: string[]) => ({
		path: "_bmad-output/epic-e/tickets/tickets.toml",
		text: rows.join("\n"),
	});
	const entry = (id: number, after: number[]) =>
		`[[entry]]\nid = ${id}\ntype = "story"\ntitle = "S${id}"\nafter = [${after}]\n`;
	const MANY = 52_000;

	it("reads a chain of 52,000 tickets that each wait for the next one", () => {
		const rows = Array.from({ length: MANY }, (_, i) =>
			entry(i + 1, i + 1 < MANY ? [i + 2] : []),
		);
		const { nodes, problems } = reader.read([EPIC, entries(rows)]);
		expect(problems).toEqual([]);
		expect(nodes[0].children).toHaveLength(MANY);
	}, 20_000);

	it("refuses a ring of 52,000 tickets in a short line, and keeps the other project's cards", () => {
		const rows = Array.from({ length: MANY }, (_, i) =>
			entry(i + 1, [i || MANY]),
		);
		const other = [
			{
				path: "_bmad/config.toml",
				text: '[core]\noutput_folder = "_bmad-output"\n',
			},
			{ path: "b/_bmad/config.toml", text: "[core]\n" },
			{ path: "b/epic-b/epic-b.md", text: "---\ntype: epic\ntitle: B\n---\n" },
		];
		const { nodes, problems } = reader.read([EPIC, entries(rows), ...other]);
		expect(outline(nodes)).toEqual(["B [planned]"]);
		expect(problems).toHaveLength(1);
		expect(problems[0].message).toMatch(/^cycle through epic-e\/1 -> /);
		expect(problems[0].message.length).toBeLessThan(300);
	}, 20_000);

	it("cuts a value of the file that a message quotes", () => {
		const long = "SECRETISH".repeat(20_000);
		const typed = entries([
			`[[entry]]\nid = 1\ntype = "${long}"\ntitle = "S"\n`,
		]);
		const lines = Array.from({ length: 2_000 }, (_, i) => `  line ${i}`);
		const leaf = {
			path: "_bmad-output/epic-e/tickets/story-a.md",
			text: `---\nid: 1\ntype: story\nstatus: |\n${lines.join("\n")}\n---\n`,
		};
		const said = (files: PlanFile[]) =>
			reader.read(files).problems.map((p) => p.message);
		expect(said([EPIC, typed])).toEqual([
			`entry 1 type '${long.slice(0, 60)}…' is not one of story, spike, bug`,
		]);
		expect(said([EPIC, leaf])).toEqual([
			"status 'line 0…' is not one of draft, ready-for-dev, in-progress, in-review, built, done, blocked, dropped",
		]);
	});
});

describe("BMad plans found by where a project keeps them", () => {
	const inTemp = (run: (dir: string) => void) => {
		const dir = mkdtempSync(join(tmpdir(), "bmad-where-"));
		try {
			run(dir);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};
	const copy = (name: string, folder: string, to: string) =>
		cpSync(join(rootOf(name), folder), to, { recursive: true });
	/** Which readers get files of `root`, and the BMad tickets, as the command reads it. */
	const shown = (root: string) => {
		const files = readPlanFiles(root, findPlanFiles(root, readers));
		const byPath = new Map(files.map((file) => [file.path, file]));
		const claimed = claimFiles(readers, byPath, root);
		const own = (claimed.get(reader) ?? []).flatMap(
			(path) => byPath.get(path) ?? [],
		);
		return {
			groups: [...claimed.keys()].map((r) => r.label),
			tickets: tickets(reader.read(own, root).nodes),
		};
	};

	it("follows an absolute output folder that lies in the folder being read", () => {
		inTemp((dir) => {
			const name = "s4-custom-output-folder";
			const plan = join(dir, "shop/docs/plan");
			copy(name, "docs/plan", plan);
			// A checklist's name in the tree: the claim has to follow the folder too.
			writeFileSync(
				join(plan, "epic-returns/tickets/todo.md"),
				"- [ ] Ship it\n",
			);
			mkdirSync(join(dir, "shop/_bmad"));
			writeFileSync(
				join(dir, "shop/_bmad/config.toml"),
				`[core]\noutput_folder = ${JSON.stringify(plan)}\n`,
			);
			for (const root of [dir, `${dir}${sep}`])
				expect(shown(root)).toEqual({
					groups: ["BMAD"],
					tickets: toolTickets(name),
				});
			// From the project's own folder the plan is outside: not followed.
			copy(name, "docs/plan", join(dir, "other/plan"));
			writeFileSync(
				join(dir, "shop/_bmad/config.toml"),
				`[core]\noutput_folder = ${JSON.stringify(join(dir, "other/plan"))}\n`,
			);
			expect(shown(join(dir, "shop")).tickets).toEqual([]);
		});
	});

	it("tells a folder in the one being read from one outside it, the platform's way", () => {
		expect(within("C:\\repo", "C:\\repo\\_bmad-output", win32)).toBe(
			"_bmad-output",
		);
		expect(within("C:\\repo\\", "c:\\Repo\\apps\\shop/plans\\", win32)).toBe(
			"apps/shop/plans",
		);
		expect(within("C:\\repo", "C:\\repo", win32)).toBe("");
		expect(
			within("\\\\host\\share\\repo", "\\\\host\\share\\repo\\a", win32),
		).toBe("a");
		for (const outside of [
			"C:\\repository",
			"C:\\",
			"D:\\repo\\plans",
			"C:\\repo\\..\\other",
		])
			expect(within("C:\\repo", outside, win32), outside).toBeUndefined();
		expect(within("/repo/", "/repo/docs/plan", posix)).toBe("docs/plan");
		expect(within("/repo", "/repo/../repo/plans/", posix)).toBe("plans");
		for (const outside of ["/repository", "/", "/repo/../other"])
			expect(within("/repo", outside, posix), outside).toBeUndefined();
	});

	it("reads a `_bmad-output` folder of a project with no config, wherever it is", () => {
		inTemp((dir) => {
			const name = "a3-mid-sprint";
			copy(name, "_bmad-output", join(dir, "apps/shop/_bmad-output"));
			expect(shown(dir)).toEqual({
				groups: ["BMAD"],
				tickets: toolTickets(name),
			});
			// Not a live plan: a copy kept as test data or an example, and what the migration puts away.
			for (const under of [
				"apps/shop/tests/fixtures",
				"examples/shop",
				"apps/old/archive-v6",
				"apps/old/.v6-v7-migration-backup-1",
			])
				copy(name, "_bmad-output", join(dir, under, "_bmad-output"));
			// A config that names another folder wins over the `_bmad-output` beside it.
			copy(name, "_bmad-output", join(dir, "apps/crm/_bmad-output"));
			mkdirSync(join(dir, "apps/crm/_bmad"));
			writeFileSync(
				join(dir, "apps/crm/_bmad/config.toml"),
				'[core]\noutput_folder = "plans"\n',
			);
			expect(shown(dir).tickets).toEqual(toolTickets(name));
		});
	});

	/**
	 * The custom-folder fixture as discovery spells it, its plan under
	 * `apps/shop/plans`, with one config at the top that names that folder, and
	 * a checklist's name among the tickets.
	 */
	const spelledAs = (output: string): PlanFile[] => {
		const from = rootOf("s4-custom-output-folder");
		const plan = filesOf(from, [...readers]).filter((file) =>
			file.path.startsWith("docs/plan/"),
		);
		return [
			{
				path: "_bmad/config.toml",
				text: `[core]\noutput_folder = ${JSON.stringify(output)}\n`,
			},
			...plan.map(({ path, text }) => ({
				path: path.replace("docs/plan/", "apps/shop/plans/"),
				text,
			})),
			{
				path: "apps/shop/plans/epic-returns/tickets/todo.md",
				text: "- [ ] Ship it\n",
			},
		];
	};
	/** Who gets the checklist-named file, and the BMad tickets, under a platform's path rules. */
	const under = (os: typeof win32, root: string, output: string) => {
		const bmad = bmadReaderOn(os);
		const all = readers.map((r) => (r === reader ? bmad : r));
		const files = spelledAs(output).sort((a, b) => (a.path < b.path ? -1 : 1));
		const byPath = new Map(files.map((file) => [file.path, file]));
		const claimed = claimFiles(all, byPath, root);
		const own = (claimed.get(bmad) ?? []).flatMap(
			(path) => byPath.get(path) ?? [],
		);
		return {
			groups: [...claimed.keys()].map((r) => r.label),
			tickets: tickets(bmad.read(own, root).nodes),
		};
	};
	const CASES = ["APPS/shop/plans", "apps/Shop/plans", "apps/shop/PLANS"];

	it.each(
		CASES,
	)("on Windows takes %s for the folder discovery found, in every form of the name", (folder) => {
		const back = folder.replaceAll("/", "\\");
		for (const output of [
			`C:\\repo\\${back}`,
			`c:/REPO/${folder}/`,
			`{project-root}\\${back}`,
			`{project-root}/${folder}`,
			folder,
			`.\\${back}`,
		])
			expect(under(win32, "C:\\repo", output), output).toEqual({
				groups: ["BMAD"],
				tickets: toolTickets("s4-custom-output-folder"),
			});
	});

	it.each(
		CASES,
	)("elsewhere takes %s for another folder than the one found", (folder) => {
		for (const output of [
			`/repo/${folder}`,
			`{project-root}/${folder}`,
			folder,
		])
			expect(under(posix, "/repo", output), output).toEqual({
				// BMAD keeps the files its names tell; the checklist in the tree is not its.
				groups: ["BMAD", "Checklists"],
				tickets: [],
			});
		expect(under(posix, "/repo", "/repo/apps/shop/plans").tickets).toEqual(
			toolTickets("s4-custom-output-folder"),
		);
	});

	it("spells a folder as discovery did only where the platform takes both for one", () => {
		const dirs = new Map([
			["", new Set(["apps", "Apps2"])],
			["apps", new Set(["shop"])],
			["apps/shop", new Set(["plans", "Plans"])],
		]);
		expect(spelled("APPS/Shop/PLANS", dirs, win32)).toBe("apps/shop/plans");
		// The spelling found wins over another that differs only in case.
		expect(spelled("apps/shop/Plans", dirs, win32)).toBe("apps/shop/Plans");
		// What discovery did not find stays as written.
		expect(spelled("APPS/Crm/Plans", dirs, win32)).toBe("apps/Crm/Plans");
		expect(spelled("", dirs, win32)).toBe("");
		expect(spelled("APPS/Shop/PLANS", dirs, posix)).toBe("APPS/Shop/PLANS");
	});

	// Needs a file system that opens `_BMAD-OUTPUT` for `_bmad-output`: Windows.
	it.skipIf(process.platform !== "win32")(
		"shows the tickets when the config spells the folder in another case (Windows)",
		() => {
			inTemp((dir) => {
				const name = "s4-custom-output-folder";
				copy(name, "docs/plan", join(dir, "_bmad-output"));
				mkdirSync(join(dir, "_bmad"));
				const config = (output: string) =>
					writeFileSync(
						join(dir, "_bmad/config.toml"),
						`[core]\noutput_folder = ${JSON.stringify(output)}\n`,
					);
				config(join(dir, "_bmad-output"));
				expect(shown(dir).tickets).toEqual(toolTickets(name));
				config(join(dir, "_BMAD-OUTPUT"));
				expect(shown(dir).tickets).toEqual(toolTickets(name));
			});
		},
	);
});
