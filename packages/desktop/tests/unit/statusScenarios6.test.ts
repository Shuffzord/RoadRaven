// st-verify scenario 6: the pane (plugins/roadraven-hud) puts each node in the
// same section the app shows it in, on the same roadmap data. The pane keeps
// its own copy of the category rule; this compares its sections, done counts
// and categories with the app's (core categoryOf, countDone) node by node.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	categoryOf,
	NEW_ROADMAP_STATUS_CONFIG,
} from "../../../../packages/core/src/statusCategory";
import {
	flatten,
	isFixingUat,
	isReadyUat,
	isUat,
	isWaitingNode,
	type RawNode,
	type StatusEntry,
	workCounts,
} from "../../../../plugins/roadraven-hud/hooks/roadmap";
import { countDone } from "../../src/mainview/lib/nodeProgress";

type Roadmap = { statusConfig?: StatusEntry[]; nodes: RawNode[] };

const n = (
	id: string,
	status: string,
	children: RawNode[] = [],
	type?: string,
): RawNode => ({ id, title: id, status, type, children });

const tree = (s: Record<string, string>) => [
	n("root", s.active, [
		n("a", s.active2, [n("a1", s.done), n("a2", s.waiting)]),
		n("b", s.waiting, [n("b1", s.open)]),
		n("c", s.done),
		n("d", s.active, [n("u1", s.active, [], "uat")]),
		n("e", s.active, [n("u2", s.waiting, [], "UAT"), n("e1", s.done)]),
	]),
];

const ROADMAPS: Record<string, Roadmap> = {
	"legacy (no statusConfig)": {
		nodes: tree({
			open: "not-started",
			active: "in-progress",
			active2: "in-progress",
			waiting: "blocked",
			done: "completed",
		}),
	},
	"new-roadmap set": {
		statusConfig: NEW_ROADMAP_STATUS_CONFIG.map((e) => ({ ...e })),
		nodes: tree({
			open: "not-started",
			active: "building",
			active2: "review",
			waiting: "blocked",
			done: "completed",
		}),
	},
	"custom parked status": {
		statusConfig: [
			{ id: "todo", category: "open" },
			{ id: "doing", category: "active" },
			{ id: "review", category: "active" },
			{ id: "parked", category: "waiting" },
			{ id: "shipped", category: "done" },
		],
		nodes: tree({
			open: "todo",
			active: "doing",
			active2: "review",
			waiting: "parked",
			done: "shipped",
		}),
	},
	"older app: entries without category": {
		statusConfig: [
			{ id: "not-started" },
			{ id: "in-progress" },
			{ id: "blocked" },
			{ id: "completed" },
			{ id: "parked" },
		],
		nodes: tree({
			open: "parked",
			active: "in-progress",
			active2: "in-progress",
			waiting: "blocked",
			done: "completed",
		}),
	},
	"samples/gsd-roadmap.json": JSON.parse(
		readFileSync(
			join(__dirname, "../../../../samples/gsd-roadmap.json"),
			"utf-8",
		),
	),
};

function walk(nodes: RawNode[]): RawNode[] {
	return nodes.flatMap((x) => [x, ...walk(x.children ?? [])]);
}

describe("scenario 6: pane sections match the app on the same roadmap", () => {
	it.each(Object.entries(ROADMAPS))("%s", (_name, roadmap) => {
		// The pane reads a category as any string; core types it.
		const schema = { statusConfig: roadmap.statusConfig } as Parameters<
			typeof categoryOf
		>[0];
		const statuses = roadmap.statusConfig ?? [];
		const pane = flatten(roadmap.nodes, statuses);
		const app = walk(roadmap.nodes);
		expect(pane.map((p) => p.id)).toEqual(app.map((a) => a.id));

		const appCategory = (x: RawNode) => categoryOf(schema, x.status);
		for (const [i, x] of app.entries()) {
			const p = pane[i];
			// The card's category and the pane's agree.
			expect(p.category, x.id).toBe(appCategory(x));
			// The card's "n / m done" and the pane's progress bar agree.
			expect(p.done, x.id).toBe(countDone(x.children ?? [], schema));
			expect(p.total, x.id).toBe((x.children ?? []).length);
		}

		// Sections: active work, waiting on the user, UAT ready, UAT fixing.
		const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
		const appWhere = (pred: (x: RawNode) => boolean) => ids(app.filter(pred));
		expect(ids(workCounts(pane).active)).toEqual(
			appWhere((x) => !isUat(x) && appCategory(x) === "active"),
		);
		expect(ids(pane.filter(isWaitingNode))).toEqual(
			appWhere((x) => !isUat(x) && appCategory(x) === "waiting"),
		);
		expect(ids(pane.filter(isReadyUat))).toEqual(
			appWhere((x) => isUat(x) && appCategory(x) === "active"),
		);
		expect(ids(pane.filter(isFixingUat))).toEqual(
			appWhere((x) => isUat(x) && appCategory(x) === "waiting"),
		);
	});

	it("puts the custom parked node in waiting and the review node in active work", () => {
		const r = ROADMAPS["custom parked status"];
		const pane = flatten(r.nodes, r.statusConfig);
		expect(pane.filter(isWaitingNode).map((p) => p.id)).toEqual(["a2", "b"]);
		expect(workCounts(pane).active.map((p) => p.id)).toEqual([
			"root",
			"a",
			"d",
			"e",
		]);
	});
});
