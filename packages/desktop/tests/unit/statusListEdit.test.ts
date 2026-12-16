import { describe, expect, it } from "vitest";
import {
	type RoadmapSchema,
	StatusConfigSchema,
} from "../../../../packages/core/src/schema";
import {
	LEGACY_STATUS_CONFIG,
	NEW_ROADMAP_STATUS_CONFIG,
} from "../../../../packages/core/src/statusCategory";
import {
	categoryMessage,
	colorMessage,
	duplicateIdMessage,
	entryShapeMessage,
	idCharacterMessage,
	inUseMessage,
	parseStatusListText,
	STATUS_LIST_MESSAGES,
	unknownKeyMessage,
} from "../../src/mainview/lib/statusListEdit";

// st-editor: the rules the status list window's Save checks, one case each.

/** A roadmap whose root has the first status and one child per other status. */
function roadmap(...statuses: string[]): Pick<RoadmapSchema, "nodes"> {
	const [first = "not-started", ...rest] = statuses;
	return {
		nodes: [
			{
				id: "root",
				title: "Root",
				status: first,
				children: rest.map((status, i) => ({
					id: `n${i}`,
					title: `N${i}`,
					status,
				})),
			},
		],
	};
}

const text = (value: unknown) => JSON.stringify(value, null, 2);

function messageOf(
	value: string,
	schema: Pick<RoadmapSchema, "nodes"> = roadmap("not-started"),
): string | null {
	const result = parseStatusListText(value, schema);
	return result.ok ? null : result.message;
}

const OPEN = { id: "not-started", label: "Not Started", category: "open" };

describe("parseStatusListText", () => {
	it("refuses text that is not valid JSON", () => {
		expect(messageOf('[{ "id": "a", }')).toBe(STATUS_LIST_MESSAGES.notJson);
	});

	it("refuses JSON that is not an array", () => {
		expect(messageOf(text(OPEN))).toBe(STATUS_LIST_MESSAGES.notArray);
		expect(messageOf('"hello"')).toBe(STATUS_LIST_MESSAGES.notArray);
	});

	it("refuses an entry without an id or label, naming its position", () => {
		expect(messageOf(text([{ label: "X", category: "open" }]))).toBe(
			entryShapeMessage(1),
		);
		expect(messageOf(text([OPEN, "parked"]))).toBe(entryShapeMessage(2));
		expect(messageOf("[null]")).toBe(entryShapeMessage(1));
		expect(messageOf(text([OPEN, { id: "x", category: "open" }]))).toBe(
			entryShapeMessage(2),
		);
	});

	it('refuses a key the app does not know, such as the typo "colour", instead of dropping it', () => {
		const typo = [
			OPEN,
			{ id: "parked", label: "Parked", category: "waiting", colour: "#aabbcc" },
		];
		expect(messageOf(text(typo))).toBe(unknownKeyMessage(2, "colour"));
		expect(unknownKeyMessage(2, "colour")).toMatch(/^Entry 2 has "colour"/);
		for (const key of Object.keys(StatusConfigSchema.shape))
			expect(unknownKeyMessage(2, "colour")).toContain(key);
	});

	it("refuses a category that is not one of the four (core's write check)", () => {
		expect(
			messageOf(
				text([OPEN, { id: "parked", label: "Parked", category: "paused" }]),
			),
		).toBe(categoryMessage("parked"));
	});

	it("refuses a status of its own without a category (core's write check)", () => {
		expect(messageOf(text([OPEN, { id: "parked", label: "Parked" }]))).toBe(
			categoryMessage("parked"),
		);
	});

	it("refuses an id that is in the list twice", () => {
		expect(messageOf(text([OPEN, { id: "not-started", label: "Again" }]))).toBe(
			duplicateIdMessage("not-started"),
		);
	});

	it('refuses an id that contains "|" or ","', () => {
		for (const id of ["a|b", "a,b"])
			expect(
				messageOf(text([OPEN, { id, label: "AB", category: "active" }])),
			).toBe(idCharacterMessage(id));
	});

	it("refuses a list without an open status", () => {
		expect(
			messageOf(
				text([{ id: "in-progress", label: "In Progress", category: "active" }]),
				roadmap("in-progress"),
			),
		).toBe(STATUS_LIST_MESSAGES.noOpen);
		// The built-in id keeps its own category when the entry leaves it out.
		expect(
			messageOf(
				text([{ id: "completed", label: "Done" }]),
				roadmap("completed"),
			),
		).toBe(STATUS_LIST_MESSAGES.noOpen);
	});

	it("refuses a list without a status that nodes use now, naming it and how many", () => {
		expect(
			messageOf(text([OPEN]), roadmap("not-started", "parked", "parked")),
		).toBe(inUseMessage("parked", 2));
		expect(inUseMessage("parked", 2)).toContain("2 nodes");
		expect(inUseMessage("parked", 1)).toContain("1 node ");
	});

	it("refuses a color the app does not accept for a status colour", () => {
		expect(
			messageOf(
				text([
					OPEN,
					{
						id: "parked",
						label: "Parked",
						color: "brown",
						category: "waiting",
					},
				]),
			),
		).toBe(colorMessage("parked"));
		expect(
			messageOf(
				text([
					OPEN,
					{ id: "parked", label: "P", color: 7, category: "waiting" },
				]),
			),
		).toBe(colorMessage("parked"));
	});

	it("accepts a valid list of its own and returns it", () => {
		const list = [
			OPEN,
			{ id: "doing", label: "Doing", category: "active" },
			{ id: "parked", label: "Parked", color: "#8a6d3b", category: "waiting" },
			{
				id: "shipped",
				label: "Shipped",
				color: "rgb(0, 128, 0)",
				category: "done",
			},
		];
		expect(
			parseStatusListText(text(list), roadmap("not-started", "doing")),
		).toEqual({ ok: true, list });
	});

	it("accepts the built-in four and a new roadmap's five", () => {
		const nodes = roadmap("not-started", "in-progress", "completed", "blocked");
		expect(parseStatusListText(text(LEGACY_STATUS_CONFIG), nodes).ok).toBe(
			true,
		);
		expect(
			parseStatusListText(text(NEW_ROADMAP_STATUS_CONFIG), roadmap("building"))
				.ok,
		).toBe(true);
	});

	it("accepts an empty array when every node uses a built-in id, refuses it when one does not", () => {
		const builtIn = roadmap(
			"not-started",
			"in-progress",
			"completed",
			"blocked",
		);
		expect(parseStatusListText("[]", builtIn)).toEqual({ ok: true, list: [] });
		expect(messageOf("[]", roadmap("not-started", "parked"))).toBe(
			inUseMessage("parked", 1),
		);
	});
});
