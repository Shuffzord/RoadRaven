// Contract tests for the public skills shipped with the Claude Code plugin
// (plugins/claude-code/skills/<name>/SKILL.md). Claude Code scans that default
// directory and namespaces each skill as roadraven:<name>. These tests keep the
// skills generic, within budget, and honest about the tools the server
// actually registers.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS_DIR = join(PLUGIN_ROOT, "skills");
const SERVER_TS = join(PLUGIN_ROOT, "src", "server.ts");

const EXPECTED_SKILLS = ["orchestrate", "work-node"];
const SKILL_MAX_LINES = 120;
const WORK_NODE_LINE_LIMIT = 110;
const REFERENCE_MAX_LINES = 60;
const DESCRIPTION_MAX_CHARS = 1024;

// Terms that belong to the RoadRaven repository's own tooling. A public skill
// that mentions one of them is telling a stranger to run something they do
// not have. (One named constant; not exported, because biome's
// noExportsInTest rule rejects exports from test files.)
const FORBIDDEN_TERMS = [
	"bun",
	"vitest",
	"biome",
	"fallow",
	"Electrobun",
	"husky",
	"scripts/phase",
	"gates.ts",
	"check-report.ts",
	"rr-agent",
	"rr-phase",
	".hutch",
	"packages/desktop",
	"(retro:",
] as const;

function listSkillDirs(): string[] {
	const found = existsSync(SKILLS_DIR)
		? readdirSync(SKILLS_DIR, { withFileTypes: true })
				.filter((entry) => entry.isDirectory())
				.map((entry) => entry.name)
		: [];
	return [...new Set([...EXPECTED_SKILLS, ...found])].sort();
}

function referenceFiles(skill: string): string[] {
	const dir = join(SKILLS_DIR, skill, "references");
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((file) => file.endsWith(".md"))
		.map((file) => join(dir, file));
}

function skillFiles(skill: string): string[] {
	return [join(SKILLS_DIR, skill, "SKILL.md"), ...referenceFiles(skill)];
}

function read(path: string): string {
	return readFileSync(path, "utf8");
}

function lineCount(text: string): number {
	return text.replace(/\n$/, "").split("\n").length;
}

function frontmatterField(text: string, field: string): string | undefined {
	const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
	const raw = new RegExp(`^${field}:[ \\t]*(.*)$`, "m").exec(block)?.[1];
	return raw?.trim().replace(/^(["'])(.*)\1$/, "$2");
}

function containsTerm(text: string, term: string): boolean {
	const escaped = term.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
	return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, "i").test(
		text,
	);
}

function toolCalls(text: string): string[] {
	return [...text.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)\(/g)].map((m) => m[1]);
}

function backtickedTokens(text: string): string[] {
	return [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
}

function relativeLinks(text: string): string[] {
	return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
		.map((m) => m[1].split("#")[0])
		.filter((href) => href !== "" && !/^[a-z][a-z0-9+.-]*:/i.test(href));
}

function registeredToolNames(): string[] {
	return [
		...read(SERVER_TS).matchAll(/server\.registerTool\(\s*"([^"]+)"/g),
	].map((m) => m[1]);
}

it("ships at least the orchestrate and work-node skills", () => {
	for (const skill of EXPECTED_SKILLS) {
		expect(existsSync(join(SKILLS_DIR, skill, "SKILL.md")), skill).toBe(true);
	}
});

it("orchestrate links its worklog fallback reference, which exists", () => {
	const reference = "references/worklog-fallback.md";
	const text = read(join(SKILLS_DIR, "orchestrate", "SKILL.md"));
	expect(text).toContain(`](${reference})`);
	expect(existsSync(join(SKILLS_DIR, "orchestrate", reference))).toBe(true);
});

it("keeps work-node under its own, tighter line budget", () => {
	const text = read(join(SKILLS_DIR, "work-node", "SKILL.md"));
	expect(lineCount(text)).toBeLessThan(WORK_NODE_LINE_LIMIT);
});

it("starts the brief template with the node marker line", () => {
	const template = read(
		join(SKILLS_DIR, "orchestrate", "references", "brief-template.md"),
	);
	// Everything above the first rule is instructions for the orchestrator;
	// the brief itself starts below it.
	const brief = template.split(/^---$/m)[1]?.trim() ?? "";
	expect(brief.split("\n")[0]).toBe("RoadRaven node: <id>");
});

it("links one shared app-unavailable reference from both skills", () => {
	const shared = join(
		SKILLS_DIR,
		"orchestrate",
		"references",
		"app-unavailable.md",
	);
	expect(existsSync(shared)).toBe(true);
	expect(read(shared)).toContain("`app_not_running`");
	for (const skill of EXPECTED_SKILLS) {
		const skillMd = join(SKILLS_DIR, skill, "SKILL.md");
		const targets = relativeLinks(read(skillMd)).map((href) =>
			resolve(dirname(skillMd), href),
		);
		expect(targets, skill).toContain(shared);
		expect(read(skillMd), skill).not.toContain("`app_not_running`");
	}
});

describe.each(listSkillDirs())("skill %s", (skill) => {
	it("uses no stage metadata key", () => {
		for (const file of skillFiles(skill)) {
			expect(read(file), file).not.toMatch(/\bstage["'`]?\s*:|["'`]stage["'`]/);
		}
	});

	it("has frontmatter with name equal to its directory and a bounded description", () => {
		const text = read(join(SKILLS_DIR, skill, "SKILL.md"));
		expect(frontmatterField(text, "name")).toBe(skill);
		const description = frontmatterField(text, "description") ?? "";
		expect(description.length).toBeGreaterThan(0);
		expect(description.length).toBeLessThanOrEqual(DESCRIPTION_MAX_CHARS);
	});

	it("stays within the line budgets", () => {
		const skillMd = join(SKILLS_DIR, skill, "SKILL.md");
		expect(lineCount(read(skillMd))).toBeLessThanOrEqual(SKILL_MAX_LINES);
		for (const file of referenceFiles(skill)) {
			expect(lineCount(read(file)), file).toBeLessThanOrEqual(
				REFERENCE_MAX_LINES,
			);
		}
	});

	it("mentions none of the repository-internal terms", () => {
		for (const file of skillFiles(skill)) {
			const text = read(file);
			const leaks = FORBIDDEN_TERMS.filter((term) => containsTerm(text, term));
			expect(leaks, file).toEqual([]);
		}
	});

	it("names only tools the MCP server registers", () => {
		const registered = registeredToolNames();
		// Guard against the extraction silently matching nothing.
		expect(registered).toContain("createNode");
		expect(registered).toContain("updateNodeStatus");
		const called = skillFiles(skill).flatMap((file) => toolCalls(read(file)));
		expect(called.length).toBeGreaterThan(0);
		expect(called.filter((name) => !registered.includes(name))).toEqual([]);
	});

	it("writes every backticked tool name in call form", () => {
		// toolCalls() only sees `name(`; a bare `name` would escape the check
		// above, so any backticked token equal to a registered tool fails here.
		const registered = registeredToolNames();
		for (const file of skillFiles(skill)) {
			const bare = backtickedTokens(read(file)).filter((token) =>
				registered.includes(token),
			);
			expect(bare, file).toEqual([]);
		}
	});

	it("reads the tree with getRoadmap({ omitNotes: true, hideCompleted: true }) or one phase with { rootId, depth }", () => {
		for (const file of skillFiles(skill)) {
			const calls = read(file).match(/getRoadmap\([^)]*\)/g) ?? [];
			for (const call of calls) {
				expect(
					[
						"getRoadmap({ omitNotes: true, hideCompleted: true })",
						"getRoadmap({ rootId, depth })",
					],
					file,
				).toContain(call);
			}
		}
	});

	it("never writes a tool name with an mcp__ prefix", () => {
		for (const file of skillFiles(skill)) {
			expect(read(file), file).not.toContain("mcp__");
		}
	});

	it("has relative links that resolve to existing files", () => {
		for (const file of skillFiles(skill)) {
			for (const href of relativeLinks(read(file))) {
				expect(
					existsSync(resolve(dirname(file), href)),
					`${file} -> ${href}`,
				).toBe(true);
			}
		}
	});
});

// Fix round 2 (proof run of both skills on a sandbox roadmap): each test pins
// the sentence that closed one finding, F1-F10.
describe("proof-run fixes", () => {
	const flat = (skill: string, file = "SKILL.md") =>
		read(join(SKILLS_DIR, skill, file)).replace(/\s+/g, " ");
	const orchestrate = () => flat("orchestrate");
	const workNode = () => flat("work-node");

	it("F1: lets a uat child carry type uat when the document defines no types", () => {
		expect(orchestrate()).toContain(
			"except `uat`, which the app and the pane know without it",
		);
	});

	it("F2: says when the goal and the stage nodes change status", () => {
		expect(orchestrate()).toContain("A stage is active while its phases run");
		expect(orchestrate()).toContain(
			"the goal is active from the first brief until you close it",
		);
	});

	it("F3: puts the round heading on the reopened task node", () => {
		expect(workNode()).toContain(
			"append `## Round <n>` to the task node's notes",
		);
		expect(workNode()).not.toContain("to that node's notes");
	});

	it("F4: a send-back leaves the phase status as it is", () => {
		expect(orchestrate()).toContain("| Sent back (fix round) | stays active |");
	});

	it("F5: an agent finishes in one updateNodes call, with a fallback", () => {
		const text = workNode();
		expect(text).toContain("`updateNodes({ updates })`");
		expect(text).toContain('notesMode: "append"');
		expect(text).toContain("`version_mismatch`");
	});

	it("F6: resumes after getOpenFile with a sweep of the plan, not the roadmap", () => {
		const text = orchestrate();
		expect(text).not.toContain('findNodes({ status: "in-progress" })');
		expect(text).toContain("right after `getOpenFile()`");
		expect(text).toContain(
			"`getRoadmap({ rootId, depth })` with the goal's id",
		);
		expect(text).toContain("`updatedAt`");
	});

	it("F7: says an append needs no expectedRevision", () => {
		expect(orchestrate()).toContain("an append never needs it");
		expect(workNode()).toContain("Appends need no `expectedRevision`");
	});

	it("F8: has a fallback for a project that is not a git repository", () => {
		expect(orchestrate()).toContain("not a git repository");
	});

	it("F9: fits the view in the loop step that builds the tree", () => {
		const text = orchestrate();
		const fit = text.indexOf("`cameraFitView()`");
		expect(fit).toBeGreaterThan(-1);
		expect(fit).toBeLessThan(text.indexOf("## The roadmap shape"));
	});

	it("F10: tells work that fixes no bug what to write under tests", () => {
		expect(workNode()).toContain("fixes no bug");
		expect(flat("orchestrate", "references/brief-template.md")).toContain(
			"fixes no bug",
		);
	});
});

// Statuses per roadmap (st-skills): the lifecycle is written in categories,
// with the default set's ids as the example and the older four still read.
describe("status categories", () => {
	const flat = (skill: string) =>
		read(join(SKILLS_DIR, skill, "SKILL.md")).replace(/\s+/g, " ");

	it.each(
		EXPECTED_SKILLS,
	)("%s reads the statuses once and uses their ids", (skill) => {
		const text = flat(skill);
		expect(text).not.toContain("Statuses are always");
		expect(text).toContain("`getStatusConfig()` once and use its ids");
	});

	it.each(
		EXPECTED_SKILLS,
	)("%s still reads for a roadmap with the older four", (skill) => {
		expect(flat(skill)).toContain("`in-progress` as its active status");
	});

	it("orchestrate writes the phase lifecycle in categories with default ids", () => {
		const text = flat("orchestrate");
		for (const row of [
			"| Brief sent | active (`building`) |",
			"| Agent reports | active (`review` if the roadmap has it) |",
			"| Verified and, where the project uses pull requests, merged | done (`completed`) |",
			"| Needs a decision | waiting (`blocked`) |",
		]) {
			expect(text).toContain(row);
		}
		expect(text).toContain("Only you or the human set a done status.");
	});

	it("work-node finishes at review, or leaves the node active, and never sets done for a phase", () => {
		const text = flat("work-node");
		expect(text).toContain(
			"`review` when the checks pass and the roadmap has it; otherwise no `status` (it stays active)",
		);
		expect(text).toContain(
			"Only the orchestrator or the human sets a done status",
		);
		expect(text).not.toContain('status: "completed"');
	});
});
