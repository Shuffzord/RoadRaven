import { describe, expect, it } from "vitest";
import {
	NEW_STATUS_CONFIG_HINT,
	NewStatusConfigSchema,
	RoadmapSchemaSchema,
	STATUS_LIST_RULE,
	statusListProblem,
	statusListProblemMessage,
} from "../../../../packages/core/src/schema";

// st-fixround: the rules of a NEW status list live in one core function;
// NewStatusConfigSchema reports its first problem. Loading stays lenient.

const OPEN = { id: "todo", label: "To do", category: "open" as const };

/** The first issue NewStatusConfigSchema reports for a list. */
function firstIssue(list: unknown) {
	const parsed = NewStatusConfigSchema.safeParse(list);
	expect(parsed.success).toBe(false);
	return parsed.error?.issues[0];
}

describe("NewStatusConfigSchema refuses what the app's editor refuses", () => {
	it("refuses the same id twice", () => {
		const list = [
			OPEN,
			{ id: "todo", label: "Again", category: "done" as const },
		];
		const problem = {
			rule: STATUS_LIST_RULE.duplicateId,
			index: 1,
			id: "todo",
		};
		expect(statusListProblem(list)).toEqual(problem);
		const issue = firstIssue(list);
		expect(issue?.message).toBe(statusListProblemMessage(problem));
		expect(issue?.path).toEqual([1, "id"]);
	});

	it("refuses a list with no status of category open; an empty list stays valid", () => {
		const list = [
			{ id: "doing", label: "Doing", category: "active" as const },
			{ id: "fin", label: "Fin", category: "done" as const },
		];
		const problem = { rule: STATUS_LIST_RULE.noOpen };
		expect(statusListProblem(list)).toEqual(problem);
		expect(firstIssue(list)?.message).toBe(statusListProblemMessage(problem));
		// A built-in id keeps its own category when the entry leaves it out.
		expect(statusListProblem([{ id: "completed", label: "Done" }])).toEqual(
			problem,
		);
		expect(NewStatusConfigSchema.safeParse([]).success).toBe(true);
	});

	it('refuses a key a status entry does not have, such as "colour"', () => {
		const list = [
			OPEN,
			{
				id: "parked",
				label: "Parked",
				category: "waiting" as const,
				colour: "#aabbcc",
			},
		];
		const problem = {
			rule: STATUS_LIST_RULE.unknownKey,
			index: 1,
			key: "colour",
		};
		expect(statusListProblem(list)).toEqual(problem);
		const issue = firstIssue(list);
		expect(issue?.message).toBe(statusListProblemMessage(problem));
		expect(issue?.path).toEqual([1, "colour"]);
	});

	it('refuses an id that contains "|" or ","', () => {
		for (const id of ["a|b", "a,b"]) {
			const list = [OPEN, { id, label: "AB", category: "active" as const }];
			const problem = { rule: STATUS_LIST_RULE.idCharacter, index: 1, id };
			expect(statusListProblem(list)).toEqual(problem);
			const issue = firstIssue(list);
			expect(issue?.message).toBe(statusListProblemMessage(problem));
			expect(issue?.path).toEqual([1, "id"]);
		}
	});

	it("the category rule is one of the rules too, as data", () => {
		const list = [OPEN, { id: "qa", label: "QA" }];
		expect(statusListProblem(list)).toEqual({
			rule: STATUS_LIST_RULE.category,
			index: 1,
			id: "qa",
		});
		expect(firstIssue(list)?.path).toEqual([1, "category"]);
	});

	it("each message names what to fix", () => {
		expect(
			statusListProblemMessage({ rule: "duplicate-id", index: 1, id: "todo" }),
		).toContain('"todo"');
		expect(
			statusListProblemMessage({
				rule: "unknown-key",
				index: 1,
				key: "colour",
			}),
		).toContain('"colour"');
		expect(
			statusListProblemMessage({ rule: "id-character", index: 1, id: "a|b" }),
		).toContain('"a|b"');
		expect(statusListProblemMessage({ rule: "no-open" })).toContain('"open"');
	});

	it("the createRoadmap hint names every rule", () => {
		for (const words of ["label", "category", "color", "|", ",", "open"])
			expect(NEW_STATUS_CONFIG_HINT).toContain(words);
	});
});

describe("loading is not touched", () => {
	const doc = (statusConfig: unknown[]) => ({
		version: "1.0",
		title: "T",
		statusConfig,
		nodes: [{ id: "a", title: "A", status: "completed" }],
	});

	it("a file whose statusConfig breaks each new rule still opens", () => {
		const broken = [
			[
				{ id: "x", label: "X", category: "open" as const },
				{ id: "x", label: "X again", category: "done" as const },
			],
			[{ id: "doing", label: "Doing", category: "active" as const }],
			[
				{
					id: "todo",
					label: "To do",
					category: "open" as const,
					colour: "#aabbcc",
				},
			],
			[
				{ id: "a|b", label: "AB", category: "open" as const },
				{ id: "c,d", label: "CD", category: "done" as const },
			],
		];
		for (const statusConfig of broken)
			expect(RoadmapSchemaSchema.safeParse(doc(statusConfig)).success).toBe(
				true,
			);
	});
});
