import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	applySnippet,
	askInitChoices,
	CLAUDE_MD_SNIPPET,
	parseInitArgs,
	resolveClaudeMdPath,
	writeSnippet,
} from "../src/init";

describe("resolveClaudeMdPath", () => {
	it("project level is ./CLAUDE.md in cwd", () => {
		expect(resolveClaudeMdPath("project", "/repo", "/home/u")).toBe(
			join("/repo", "CLAUDE.md"),
		);
	});

	it("user level is ~/.claude/CLAUDE.md", () => {
		expect(resolveClaudeMdPath("user", "/repo", "/home/u")).toBe(
			join("/home/u", ".claude", "CLAUDE.md"),
		);
	});
});

describe("CLAUDE_MD_SNIPPET", () => {
	const flatSnippet = () => CLAUDE_MD_SNIPPET.replace(/\s+/g, " ");

	it("tells agents to read the roadmap with omitNotes: true and hideCompleted: true", () => {
		expect(CLAUDE_MD_SNIPPET).toContain(
			"`getRoadmap` with `omitNotes: true` and `hideCompleted: true`",
		);
	});

	it("carries the rules that must survive a context summary", () => {
		expect(CLAUDE_MD_SNIPPET).toContain("Done means done");
		expect(CLAUDE_MD_SNIPPET).toContain("`RoadRaven node: <id>`");
		expect(CLAUDE_MD_SNIPPET).toContain("`RoadRaven node: none (<reason>)`");
		expect(flatSnippet()).toContain(
			"`findNodes` with `status` set to the ids of the active and waiting statuses",
		);
	});

	it("reads the statuses once and writes the lifecycle in categories", () => {
		const text = flatSnippet();
		expect(text).toContain("`getStatusConfig` once and use its ids");
		expect(text).not.toContain("| `in-progress` |");
		for (const cell of [
			"| active (`building`) |",
			"| active (`review` if the roadmap has it) |",
			"| done (`completed`) |",
			"| waiting (`blocked`) |",
		]) {
			expect(text).toContain(cell);
		}
	});

	it("still reads for a roadmap with the older four statuses", () => {
		expect(flatSnippet()).toContain("`in-progress` as its active status");
	});

	it("an agent finishes at review or active; only the sender or the human sets done", () => {
		const text = flatSnippet();
		expect(text).toContain(
			"An agent given a node sets it `review` when the roadmap has it, otherwise leaves it active",
		);
		expect(text).toContain(
			"only whoever sent the brief, or the human, sets a done status",
		);
	});

	it("names no single project's file and no stage key", () => {
		expect(CLAUDE_MD_SNIPPET).not.toContain("roadmap.json");
		expect(CLAUDE_MD_SNIPPET).not.toMatch(/\bstage\b/);
	});
});

// The block exactly as 0.9.2 wrote it. A literal on purpose: it stands for
// files already on users' disks, so it must not follow CLAUDE_MD_SNIPPET.
const SNIPPET_0_9_2 = `<!-- roadraven:start -->
## RoadRaven (planning)

This project's plan is a RoadRaven roadmap (\`roadmap.json\`), shown live in the
RoadRaven desktop app and edited through the \`roadraven\` MCP tools.

- Before multi-step work, call \`getRoadmap\` with \`omitNotes: true\` and \`hideCompleted: true\`
  and find the node for the task (\`getNode\` reads its notes). If none exists, create
  one with \`createNode\` under the right parent.
- Mark the node as started with \`updateNodeStatus\` when you begin and as
  finished (or blocked) when you are done. Use the status names from
  \`getStatusConfig\`. Do this per task, not at the end.
- Record discovered sub-tasks as child nodes. Put decisions and findings in the
  node's notes with \`updateNodeNotes\`.
- If a tool returns \`app_not_running\`, tell the user to start RoadRaven, then
  continue the work without it.
<!-- roadraven:end -->
`;

describe("applySnippet", () => {
	it("returns just the snippet for a missing or empty file", () => {
		expect(applySnippet(undefined)).toBe(CLAUDE_MD_SNIPPET);
		expect(applySnippet("")).toBe(CLAUDE_MD_SNIPPET);
	});

	it("appends after existing content with a blank line, keeping it intact", () => {
		const existing = "# My project\n\nSome rules.\n";
		const out = applySnippet(existing);
		expect(out.startsWith(existing)).toBe(true);
		expect(out).toBe(`${existing}\n${CLAUDE_MD_SNIPPET}`);
	});

	it("is idempotent: applying twice yields the same content", () => {
		const once = applySnippet("# My project\n");
		expect(applySnippet(once)).toBe(once);
	});

	it("replaces a stale marked block in place and keeps text around it", () => {
		const stale =
			"# Top\n\n<!-- roadraven:start -->\nold text\n<!-- roadraven:end -->\n\n## Below\n";
		const out = applySnippet(stale);
		expect(out).not.toContain("old text");
		expect(out.startsWith("# Top\n\n<!-- roadraven:start -->")).toBe(true);
		expect(out.endsWith("<!-- roadraven:end -->\n\n## Below\n")).toBe(true);
		expect(out.match(/roadraven:start/g)).toHaveLength(1);
	});
});

describe("writeSnippet", () => {
	let dir: string;
	afterEach(() => {
		if (dir) rmSync(dir, { recursive: true, force: true });
	});

	it("creates the file and parent directory when missing", () => {
		dir = mkdtempSync(join(tmpdir(), "rr-init-"));
		const path = join(dir, ".claude", "CLAUDE.md");
		expect(writeSnippet(path)).toBe("created");
		expect(readFileSync(path, "utf8")).toBe(CLAUDE_MD_SNIPPET);
	});

	it("upgrades a 0.9.2 block to the current one and leaves the rest alone", () => {
		dir = mkdtempSync(join(tmpdir(), "rr-init-"));
		const path = join(dir, "CLAUDE.md");
		const before = "# Rules\n\n  Indented, trailing spaces.  \n\n";
		const after = "\n## Below\n\nNo newline at the end";
		writeFileSync(path, before + SNIPPET_0_9_2 + after, "utf8");
		expect(writeSnippet(path)).toBe("updated");
		const content = readFileSync(path, "utf8");
		expect(content).toBe(before + CLAUDE_MD_SNIPPET + after);
		expect(content.match(/roadraven:start/g)).toHaveLength(1);
		expect(content).not.toContain("roadmap.json");
	});

	it("appends to an existing file, then updates on a second run", () => {
		dir = mkdtempSync(join(tmpdir(), "rr-init-"));
		const path = join(dir, "CLAUDE.md");
		writeFileSync(path, "# Rules\n", "utf8");
		expect(writeSnippet(path)).toBe("appended");
		expect(writeSnippet(path)).toBe("updated");
		const content = readFileSync(path, "utf8");
		expect(content.startsWith("# Rules\n")).toBe(true);
		expect(content.match(/roadraven:start/g)).toHaveLength(1);
	});
});

describe("parseInitArgs", () => {
	it("reads --yes and --level", () => {
		expect(parseInitArgs(["--level", "user", "--yes"])).toEqual({
			yes: true,
			level: "user",
		});
		expect(parseInitArgs([])).toEqual({ yes: false, level: undefined });
	});

	it("ignores an invalid --level value", () => {
		expect(parseInitArgs(["--level", "global"]).level).toBeUndefined();
	});
});

describe("askInitChoices", () => {
	const scripted = (...answers: string[]) => ({
		question: async () => answers.shift() ?? "",
	});

	it("returns undefined when the user declines", async () => {
		expect(await askInitChoices(scripted("n"), { yes: false })).toBeUndefined();
	});

	it("defaults to project on Enter and accepts 'u' for user", async () => {
		expect(await askInitChoices(scripted("", ""), { yes: false })).toBe(
			"project",
		);
		expect(await askInitChoices(scripted("y", "u"), { yes: false })).toBe(
			"user",
		);
	});

	it("skips the confirmation with --yes and keeps a given level", async () => {
		expect(await askInitChoices(scripted(), { yes: true, level: "user" })).toBe(
			"user",
		);
	});
});
