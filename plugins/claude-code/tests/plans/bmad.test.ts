import { describe, expect, it } from "vitest";
import { bmadReader } from "../../src/plans/readers/bmad";
import type { PlanFile, PlanNode } from "../../src/plans/types";

const read = (files: Record<string, string>) => {
	const list: PlanFile[] = Object.entries(files).map(([path, text]) => ({
		path,
		text,
	}));
	return bmadReader.read(list.sort((a, b) => a.path.localeCompare(b.path)));
};

const flat = (nodes: PlanNode[]): PlanNode[] =>
	nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);

const byKey = (nodes: PlanNode[], key: string) =>
	flat(nodes).find((n) => n.type === "plan" && n.key === key);

const ART = "_bmad-output/implementation-artifacts";

describe("bmad reader", () => {
	it("claims plan files and leaves tool sources and notes alone", () => {
		for (const path of [
			`${ART}/sprint-status.yaml`,
			`${ART}/1-2-login.md`,
			"docs/stories/1.2.story.md",
			"docs/prd/epic-1-foundation.md",
		])
			expect(bmadReader.matches(path), path).toBe(true);
		for (const path of [
			".bmad-core/templates/story-tmpl.md",
			".logs/a/999-story-1-1.md",
			"_bmad-output/planning-artifacts/story-split-gate.md",
			`${ART}/epic-1-retro-2026-01-01.md`,
			"docs/prd/epic-list.md",
		])
			expect(bmadReader.matches(path), path).toBe(false);
	});

	it("reads sprint keys in both the flat and the nested form", () => {
		const { nodes } = read({
			[`${ART}/sprint-status.yaml`]: [
				"development_status:",
				"  epic-1: in-progress",
				"  1-1-set-up: done # merged",
				"  1-2-log-in:",
				"    status: review",
				'    description: "x"',
				"  epic-1-retrospective: optional",
				"action_items:",
				"  - id: 9",
			].join("\n"),
		});
		expect(byKey(nodes, "1.1")?.status).toBe("done");
		expect(byKey(nodes, "1.2")?.status).toBe("review");
		expect(flat(nodes)).toHaveLength(4);
	});

	it("takes titles from epics and tasks from the story file, and the further status", () => {
		const { nodes } = read({
			"_bmad-output/planning-artifacts/epics.md":
				"## Epic 1: Accounts\n### Story 1.1: Sign up\n### Story 1.2: Log in\n",
			[`${ART}/sprint-status.yaml`]:
				"development_status:\n  1-1-sign-up: in-progress\n",
			[`${ART}/1-1-sign-up.md`]:
				"# Story 1.1: Sign up\n\nStatus: done\n\n## Tasks / Subtasks\n- [x] Task 1: Form (AC: 1)\n  - [ ] Validate\n",
		});
		expect(nodes[0]).toMatchObject({ title: "Accounts", type: "phase" });
		expect(byKey(nodes, "1.1")).toMatchObject({
			title: "Sign up",
			status: "done",
			children: [
				{
					title: "Form",
					key: "1",
					status: "done",
					children: [{ title: "Validate" }],
				},
			],
		});
		expect(byKey(nodes, "1.2")?.status).toBe("backlog");
	});

	it("reads a v4 status section, keeping the tool's words", () => {
		const { nodes, statuses } = read({
			"docs/stories/2.1.story.md":
				"# Story 2.1: API\n\n## Status\n\nReady for Review\n",
		});
		expect(byKey(nodes, "2.1")?.status).toBe("ready-for-review");
		expect(statuses.find((s) => s.id === "ready-for-review")?.category).toBe(
			"waiting",
		);
	});

	it("merges a ticket's plan file, which holds the status, into the ticket", () => {
		const dir = "_bmad-output/initiative-x/epic-summary";
		const { nodes } = read({
			[`${dir}/story-jobs.md`]: '---\ntype: story\ntitle: "Jobs"\n---\n',
			[`${dir}/story-jobs-plan.md`]:
				"---\ntitle: 'Jobs'\nstatus: 'built'\n---\n",
		});
		expect(flat(nodes).filter((n) => n.type === "plan")).toMatchObject([
			{ title: "Jobs", status: "built" },
		]);
	});

	it("keeps two projects of one repo apart", () => {
		const { nodes } = read({
			"a/docs/stories/1.1.story.md": "# One\n",
			"b/docs/stories/1.1.story.md": "# Two\n",
		});
		expect(nodes.map((n) => n.title)).toEqual(["a", "b"]);
	});
});
