// Browser mode: which kind of store change a host snapshot needs.
import { describe, expect, it } from "vitest";
import { sameContent } from "../../../../../packages/core/src/equality";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import {
	classifyChange,
	syncNodesInPlace,
	withTopLevelOf,
} from "../../../src/mainview/browser/schemaDiff";

const make = (): RoadmapSchema => ({
	version: "1.0",
	title: "T",
	revision: 3,
	statusConfig: [{ id: "todo", label: "To do", category: "open" }],
	nodes: [
		{
			id: "R",
			title: "Root",
			status: "todo",
			children: [{ id: "A", title: "A", status: "todo", notes: "n" }],
		},
	],
});

describe("sameContent", () => {
	it("ignores the revision counter and nothing else", () => {
		expect(sameContent(make(), { ...make(), revision: 99 })).toBe(true);
		expect(sameContent(make(), { ...make(), title: "Other" })).toBe(false);
		expect(sameContent(null, null)).toBe(true);
		expect(sameContent(make(), null)).toBe(false);
	});
});

describe("classifyChange", () => {
	it("is none for equal documents", () => {
		expect(classifyChange(make(), { ...make(), revision: 4 })).toBe("none");
	});

	it("is in-place for a field of a node or of the roadmap", () => {
		const status = make();
		(status.nodes[0].children ?? [])[0].status = "done";
		expect(classifyChange(make(), status)).toBe("in-place");
		expect(classifyChange(make(), { ...make(), statusConfig: [] })).toBe(
			"in-place",
		);
	});

	it("is structural for a title, an added node or another order", () => {
		const renamed = make();
		renamed.nodes[0].title = "Renamed";
		expect(classifyChange(make(), renamed)).toBe("structural");
		const added = make();
		added.nodes[0].children?.push({ id: "B", title: "B", status: "todo" });
		expect(classifyChange(make(), added)).toBe("structural");
		const moved = make();
		moved.nodes.push(...(moved.nodes[0].children ?? []));
		moved.nodes[0].children = [];
		expect(classifyChange(make(), moved)).toBe("structural");
	});

	it("does not call an empty child list a new tree", () => {
		const withList = make();
		(withList.nodes[0].children ?? [])[0].children = [];
		expect(classifyChange(make(), withList)).toBe("in-place");
	});
});

describe("syncNodesInPlace", () => {
	it("changes, adds and removes fields on the same node objects", () => {
		const current = make();
		const child = current.nodes[0].children?.[0];
		const target = make();
		target.nodes[0].children = [
			{ id: "A", title: "A", status: "done", metadata: { k: 1 }, children: [] },
		];
		syncNodesInPlace(current.nodes, target.nodes);
		expect(current.nodes[0].children?.[0]).toBe(child);
		expect(child).toEqual(target.nodes[0].children[0]);
		expect("notes" in (child ?? {})).toBe(false);
		expect(sameContent(current, target)).toBe(true);
	});

	it("does not share objects with the target", () => {
		const current = make();
		const target = make();
		(target.nodes[0].children ?? [])[0].metadata = { k: { deep: 1 } };
		syncNodesInPlace(current.nodes, target.nodes);
		expect(current.nodes[0].children?.[0].metadata).not.toBe(
			target.nodes[0].children?.[0].metadata,
		);
	});
});

describe("withTopLevelOf", () => {
	it("keeps the reference of a value that did not change", () => {
		const current = make();
		const target = { ...make(), title: "New title", revision: 8 };
		const next = withTopLevelOf(target, current, current.nodes);
		expect(next.title).toBe("New title");
		expect(next.revision).toBe(8);
		expect(next.statusConfig).toBe(current.statusConfig);
		expect(next.nodes).toBe(current.nodes);
	});
});
