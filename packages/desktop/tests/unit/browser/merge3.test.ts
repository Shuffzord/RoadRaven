// Browser mode: the three-way merge a tab runs when a host snapshot arrives
// while it still has edits the host has not accepted.
import { describe, expect, it } from "vitest";
import { jsonEqual } from "../../../../../packages/core/src/equality";
import { merge3 } from "../../../../../packages/core/src/merge3";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";

type Extra = Partial<Omit<RoadmapNode, "id" | "children">>;

function n(
	id: string,
	children?: RoadmapNode[],
	extra: Extra = {},
): RoadmapNode {
	return {
		id,
		title: id,
		status: "not-started",
		...extra,
		...(children ? { children } : {}),
	};
}

function doc(nodes: RoadmapNode[], extra: Partial<RoadmapSchema> = {}) {
	return { version: "1.0", title: "T", ...extra, nodes } as RoadmapSchema;
}

/** The tree as text: `R(A,B(C))`. */
function shape(schema: RoadmapSchema): string {
	const walk = (list: RoadmapNode[]): string =>
		list
			.map((node) =>
				node.children?.length ? `${node.id}(${walk(node.children)})` : node.id,
			)
			.join(",");
	return walk(schema.nodes);
}

function find(schema: RoadmapSchema, id: string): RoadmapNode | undefined {
	const walk = (list: RoadmapNode[]): RoadmapNode | undefined => {
		for (const node of list) {
			if (node.id === id) return node;
			const below = walk(node.children ?? []);
			if (below) return below;
		}
		return undefined;
	};
	return walk(schema.nodes);
}

function deepFreeze<T>(value: T): T {
	if (value && typeof value === "object") {
		for (const inner of Object.values(value)) deepFreeze(inner);
		Object.freeze(value);
	}
	return value;
}

const BASE = () => doc([n("R", [n("A", [n("A1"), n("A2")]), n("B"), n("C")])]);

describe("jsonEqual", () => {
	it("ignores key order and treats undefined as a missing key", () => {
		expect(
			jsonEqual({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }),
		).toBe(true);
		expect(jsonEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
	});

	it("tells different values, lengths and kinds apart", () => {
		expect(jsonEqual({ a: 1 }, { a: 2 })).toBe(false);
		expect(jsonEqual([1, 2], [1])).toBe(false);
		expect(jsonEqual([], {})).toBe(false);
		expect(jsonEqual(null, {})).toBe(false);
		expect(jsonEqual("a", "a")).toBe(true);
	});
});

describe("merge3: fields", () => {
	it("returns remote when local made no edit, and local when remote made none", () => {
		const base = BASE();
		const remote = doc([n("R", [n("A", [n("A1")]), n("C"), n("D")])]);
		expect(merge3(base, BASE(), remote)).toEqual(remote);
		expect(merge3(base, remote, BASE())).toEqual(remote);
	});

	it("keeps edits to different fields of the same node", () => {
		const local = BASE();
		(find(local, "B") as RoadmapNode).notes = "typed in the tab";
		const remote = BASE();
		(find(remote, "B") as RoadmapNode).status = "completed";
		const merged = find(merge3(BASE(), local, remote), "B");
		expect(merged).toMatchObject({
			notes: "typed in the tab",
			status: "completed",
		});
	});

	it("keeps edits to different nodes", () => {
		const local = BASE();
		(find(local, "A1") as RoadmapNode).title = "renamed here";
		const remote = BASE();
		(find(remote, "C") as RoadmapNode).status = "blocked";
		const merged = merge3(BASE(), local, remote);
		expect(find(merged, "A1")?.title).toBe("renamed here");
		expect(find(merged, "C")?.status).toBe("blocked");
	});

	it("lets local win when both changed the same field", () => {
		const local = BASE();
		(find(local, "B") as RoadmapNode).status = "in-progress";
		const remote = BASE();
		(find(remote, "B") as RoadmapNode).status = "completed";
		expect(find(merge3(BASE(), local, remote), "B")?.status).toBe(
			"in-progress",
		);
	});

	it("removes a field local removed and takes one remote added", () => {
		const base = doc([
			n("R", [n("A", undefined, { notes: "old", type: "task" })]),
		]);
		const local = doc([n("R", [n("A", undefined, { type: "task" })])]);
		const remote = doc([
			n("R", [
				n("A", undefined, { notes: "old", type: "task", metadata: { k: 1 } }),
			]),
		]);
		const merged = find(merge3(base, local, remote), "A") as RoadmapNode;
		expect("notes" in merged).toBe(false);
		expect(merged.metadata).toEqual({ k: 1 });
	});

	it("does not count an equal object as a local change", () => {
		const base = doc([n("R", undefined, { metadata: { a: 1, b: 2 } })]);
		const local = doc([n("R", undefined, { metadata: { b: 2, a: 1 } })]);
		const remote = doc([n("R", undefined, { metadata: { a: 1, b: 3 } })]);
		expect(find(merge3(base, local, remote), "R")?.metadata).toEqual({
			a: 1,
			b: 3,
		});
	});

	it("merges the roadmap's own keys and takes the host's revision", () => {
		const base = doc([n("R")], { title: "Old", revision: 4 });
		const local = doc([n("R")], { title: "Named in the tab", revision: 5 });
		const remote = doc([n("R")], {
			title: "Old",
			revision: 9,
			statusConfig: [{ id: "todo", label: "To do", category: "open" }],
		});
		const merged = merge3(base, local, remote);
		expect(merged.title).toBe("Named in the tab");
		expect(merged.revision).toBe(9);
		expect(merged.statusConfig).toEqual(remote.statusConfig);
	});

	it("keeps the host's key order, so the file on disk does not reshuffle", () => {
		const base = doc([
			{ id: "R", title: "R", status: "not-started", notes: "n" },
		]);
		const local = doc([
			{ id: "R", notes: "edited", status: "not-started", title: "R" },
		]);
		const remote = doc([
			{ id: "R", title: "R", status: "completed", notes: "n" },
		]);
		expect(Object.keys(merge3(base, local, remote).nodes[0])).toEqual([
			"id",
			"title",
			"status",
			"notes",
		]);
	});

	it("does not mutate its inputs", () => {
		const base = deepFreeze(BASE());
		const local = deepFreeze(
			doc([n("R", [n("B"), n("A", [n("A1"), n("A2"), n("L")])])]),
		);
		const remote = deepFreeze(
			doc([n("R", [n("A", [n("A1")]), n("B"), n("C"), n("X")])]),
		);
		expect(() => merge3(base, local, remote)).not.toThrow();
	});
});

describe("merge3: adding", () => {
	it("keeps a child each side added to the same parent", () => {
		const local = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("B"), n("C"), n("L")]),
		]);
		const remote = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("B"), n("C"), n("X")]),
		]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,A2),B,C,L,X)");
	});

	it("puts a node only one side has next to its neighbour there", () => {
		const local = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("L"), n("B"), n("C")]),
		]);
		const remote = doc([
			n("R", [n("X"), n("A", [n("A1"), n("A2")]), n("B"), n("C")]),
		]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(X,A(A1,A2),L,B,C)");
	});

	it("treats the same new id on both sides as one node (the tab's own edit coming back)", () => {
		const local = doc([n("R", [n("N", undefined, { title: "typed more" })])]);
		const remote = doc([
			n("R", [n("N", undefined, { title: "typed", notes: "host" })]),
		]);
		const merged = merge3(doc([n("R")]), local, remote);
		expect(shape(merged)).toBe("R(N)");
		// Local's value where it has one, the host's for a key only it has.
		expect(find(merged, "N")).toMatchObject({
			title: "typed more",
			notes: "host",
		});
	});

	it("keeps a subtree remote added", () => {
		const remote = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("B", [n("X", [n("X1")])]), n("C")]),
		]);
		const local = BASE();
		(find(local, "C") as RoadmapNode).status = "completed";
		const merged = merge3(BASE(), local, remote);
		expect(shape(merged)).toBe("R(A(A1,A2),B(X(X1)),C)");
		expect(find(merged, "C")?.status).toBe("completed");
	});
});

describe("merge3: deleting", () => {
	it("holds a local delete against a remote field edit", () => {
		const local = doc([n("R", [n("A", [n("A1"), n("A2")]), n("C")])]);
		const remote = BASE();
		(find(remote, "B") as RoadmapNode).status = "completed";
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,A2),C)");
	});

	it("holds a remote delete against a local field edit", () => {
		const local = BASE();
		(find(local, "B") as RoadmapNode).notes = "still typing";
		const remote = doc([n("R", [n("A", [n("A1"), n("A2")]), n("C")])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,A2),C)");
	});

	it("holds a delete both sides made", () => {
		const gone = doc([n("R", [n("B"), n("C")])]);
		expect(shape(merge3(BASE(), gone, gone))).toBe("R(B,C)");
	});

	it("brings a remotely deleted parent back, whole, for a child local added under it", () => {
		const local = doc([
			n("R", [n("A", [n("A1"), n("A2"), n("L")]), n("B"), n("C")]),
		]);
		const remote = doc([n("R", [n("B"), n("C")])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,A2,L),B,C)");
	});

	it("brings a locally deleted parent back for a child remote added under it", () => {
		const local = doc([n("R", [n("B"), n("C")])]);
		const remote = doc([
			n("R", [n("A", [n("A1"), n("A2"), n("X")]), n("B"), n("C")]),
		]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,A2,X),B,C)");
	});

	it("brings back every deleted ancestor a new node needs", () => {
		const base = doc([n("R", [n("A", [n("A1", [n("A11")])]), n("B")])]);
		const local = doc([
			n("R", [n("A", [n("A1", [n("A11", [n("L")])])]), n("B")]),
		]);
		const remote = doc([n("R", [n("B")])]);
		expect(shape(merge3(base, local, remote))).toBe("R(A(A1(A11(L))),B)");
	});

	it("leaves a child remote deleted on its own deleted when its parent comes back", () => {
		// Remote deleted A2 itself (A is still there) and local added under A.
		const local = doc([
			n("R", [n("A", [n("A1"), n("A2"), n("L")]), n("B"), n("C")]),
		]);
		const remote = doc([n("R", [n("A", [n("A1")]), n("B"), n("C")])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,L),B,C)");
	});

	it("keeps a node local moved out of a subtree remote deleted, with its own children", () => {
		const base = doc([
			n("R", [n("A", [n("A1", [n("A11")]), n("A2")]), n("B")]),
		]);
		const local = doc([
			n("R", [n("A", [n("A2")]), n("B", [n("A1", [n("A11")])])]),
		]);
		const remote = doc([n("R", [n("B")])]);
		expect(shape(merge3(base, local, remote))).toBe("R(B(A1(A11)))");
	});

	it("keeps a node remote moved out of a subtree local deleted", () => {
		const local = doc([n("R", [n("B"), n("C")])]);
		const remote = doc([
			n("R", [n("A", [n("A2")]), n("B", [n("A1")]), n("C")]),
		]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(B(A1),C)");
	});

	it("keeps a node deleted that the user deleted itself, even if remote moved it", () => {
		const local = doc([n("R", [n("A", [n("A1"), n("A2")]), n("C")])]);
		const remote = doc([n("R", [n("A", [n("A1"), n("A2"), n("B")]), n("C")])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,A2),C)");
	});

	it("never leaves a roadmap without a root", () => {
		const base = doc([n("A"), n("B")]);
		const merged = merge3(base, doc([n("B")]), doc([n("A")]));
		expect(merged.nodes.length).toBeGreaterThan(0);
		expect(shape(merged)).toBe("B");
	});
});

describe("merge3: moving and ordering", () => {
	it("keeps a local move together with a remote edit of the moved node", () => {
		const local = doc([n("R", [n("A", [n("A1"), n("A2"), n("B")]), n("C")])]);
		const remote = BASE();
		(find(remote, "B") as RoadmapNode).status = "completed";
		const merged = merge3(BASE(), local, remote);
		expect(shape(merged)).toBe("R(A(A1,A2,B),C)");
		expect(find(merged, "B")?.status).toBe("completed");
	});

	it("follows a remote move of a node local only edited", () => {
		const local = BASE();
		(find(local, "B") as RoadmapNode).notes = "note";
		const remote = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("C", [n("B")])]),
		]);
		const merged = merge3(BASE(), local, remote);
		expect(shape(merged)).toBe("R(A(A1,A2),C(B))");
		expect(find(merged, "B")?.notes).toBe("note");
	});

	it("lets local win when both moved the same node", () => {
		const local = doc([n("R", [n("A", [n("A1"), n("A2"), n("B")]), n("C")])]);
		const remote = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("C", [n("B")])]),
		]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A1,A2,B),C)");
	});

	it("keeps moves of different nodes from both sides", () => {
		const local = doc([n("R", [n("A", [n("A2")]), n("B", [n("A1")]), n("C")])]);
		const remote = doc([n("R", [n("A", [n("A1"), n("A2"), n("C")]), n("B")])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(A(A2,C),B(A1))");
	});

	it("keeps a local reorder and adds what remote added", () => {
		const local = doc([n("R", [n("C"), n("B"), n("A", [n("A1"), n("A2")])])]);
		const remote = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("B"), n("X"), n("C")]),
		]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(C,B,X,A(A1,A2))");
	});

	it("follows a remote reorder and adds what local added", () => {
		const local = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("B"), n("C"), n("L")]),
		]);
		const remote = doc([n("R", [n("C"), n("B"), n("A", [n("A1"), n("A2")])])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(C,L,B,A(A1,A2))");
	});

	it("lets local's order win when both reordered the same list", () => {
		const local = doc([n("R", [n("B"), n("A", [n("A1"), n("A2")]), n("C")])]);
		const remote = doc([n("R", [n("C"), n("B"), n("A", [n("A1"), n("A2")])])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(B,A(A1,A2),C)");
	});

	it("drops a remotely deleted node from a list local reordered", () => {
		const local = doc([n("R", [n("C"), n("B"), n("A", [n("A1"), n("A2")])])]);
		const remote = doc([n("R", [n("A", [n("A1"), n("A2")]), n("C")])]);
		expect(shape(merge3(BASE(), local, remote))).toBe("R(C,A(A1,A2))");
	});

	it("keeps local's structure when the two sides' moves would make a loop", () => {
		const base = doc([n("R", [n("A"), n("B")])]);
		const local = doc([n("R", [n("B", [n("A")])])]);
		const remote = doc([n("R", [n("A", [n("B", [n("X")])])])]);
		const merged = merge3(base, local, remote);
		// A under B (local) and B under A (remote) cannot both hold.
		expect(shape(merged)).toBe("R(B(A,X))");
	});

	it("restructures on both sides in different places", () => {
		const base = doc([
			n("R", [n("A", [n("A1"), n("A2")]), n("B", [n("B1"), n("B2")])]),
		]);
		const local = doc([
			n("R", [n("A", [n("A2"), n("A1"), n("L")]), n("B", [n("B1"), n("B2")])]),
		]);
		const remote = doc([
			n("R", [n("B", [n("B2"), n("X")]), n("A", [n("A1"), n("A2")])]),
		]);
		expect(shape(merge3(base, local, remote))).toBe("R(B(B2,X),A(A2,A1,L))");
	});
});

describe("merge3: children lists", () => {
	it("writes an empty list only where the node already carried one", () => {
		const base = doc([n("R", [n("A", [n("A1")]), n("B", [])])]);
		const local = doc([n("R", [n("A", []), n("B", [])])]);
		const merged = merge3(base, local, base);
		expect(find(merged, "A")?.children).toEqual([]);
		expect(find(merged, "B")?.children).toEqual([]);
		expect(
			"children" in (find(merge3(BASE(), BASE(), BASE()), "B") ?? {}),
		).toBe(false);
	});
});

describe("merge3: statuses in use", () => {
	const TODO = { id: "todo", label: "To do", category: "open" } as const;
	const REVIEW = { id: "review", label: "Review", category: "active" } as const;
	const DONE = { id: "done", label: "Done", category: "done" } as const;
	const listed = (
		status: string,
		statusConfig: RoadmapSchema["statusConfig"],
	): RoadmapSchema =>
		doc([n("R", [n("A", undefined, { status })])], { statusConfig });
	const ids = (schema: RoadmapSchema) =>
		schema.statusConfig?.map((entry) => entry.id);

	it("keeps a status remote removed when the user just set a node to it", () => {
		const base = listed("todo", [TODO, REVIEW, DONE]);
		const local = listed("review", [TODO, REVIEW, DONE]);
		const remote = listed("todo", [TODO, DONE]);
		const merged = merge3(base, local, remote);
		expect(find(merged, "A")?.status).toBe("review");
		// Back where it was, as base had it.
		expect(merged.statusConfig).toEqual([TODO, REVIEW, DONE]);
		expect(RoadmapSchemaSchema.safeParse(merged).success).toBe(true);
	});

	it("keeps a status the user removed when remote just set a node to it", () => {
		const base = listed("todo", [TODO, DONE, REVIEW]);
		const local = listed("todo", [DONE, TODO]);
		const remote = listed("review", [TODO, DONE, REVIEW]);
		const merged = merge3(base, local, remote);
		expect(find(merged, "A")?.status).toBe("review");
		// The user's order, and the entry after the neighbour it had.
		expect(ids(merged)).toEqual(["done", "review", "todo"]);
		expect(RoadmapSchemaSchema.safeParse(merged).success).toBe(true);
	});

	it("lets a removal stand when no node carries the status", () => {
		const base = listed("todo", [TODO, REVIEW, DONE]);
		const local = listed("done", [TODO, REVIEW, DONE]);
		const remote = listed("todo", [TODO, DONE]);
		expect(ids(merge3(base, local, remote))).toEqual(["todo", "done"]);
	});

	it("puts nothing back into a list that is gone altogether", () => {
		const base = listed("todo", [TODO, REVIEW, DONE]);
		const local = listed("review", [TODO, REVIEW, DONE]);
		const { statusConfig: _gone, ...remote } = listed("todo", []);
		const merged = merge3(base, local, remote as RoadmapSchema);
		// The built-in four apply; that is the host's to refuse, not a list of
		// one status this merge made up.
		expect(merged.statusConfig).toBeUndefined();
		expect(find(merged, "A")?.status).toBe("review");
	});

	it("does not mutate its inputs", () => {
		const base = deepFreeze(listed("todo", [TODO, REVIEW, DONE]));
		const local = deepFreeze(listed("review", [TODO, REVIEW, DONE]));
		const remote = deepFreeze(listed("todo", [TODO, DONE]));
		expect(ids(merge3(base, local, remote))).toEqual([
			"todo",
			"review",
			"done",
		]);
	});
});
