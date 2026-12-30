// Browser-mode host: taking a tab's whole schema (browser.docSync) on the
// document it holds. What counts as "the tab has what the host has" is pinned
// here: the host asks whether the file would be the same, which is stricter
// than the tab's own question in one place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sameContent } from "../../../../../packages/core/src/equality";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";

vi.mock("electrobun/view", () => ({
	Electroview: class {
		static defineRPC = () => ({});
		rpc = { request: {} };
	},
}));

import { syncFromTab } from "../../../src/host/documentHost";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const FILE = "/work/plan.json";

function plan(root: Record<string, unknown> = {}): RoadmapSchema {
	return {
		version: "1.0",
		title: "Plan",
		revision: 3,
		nodes: [
			{
				id: "R",
				title: "Root",
				status: "not-started",
				metadata: { owner: "ann", size: 2 },
				plugin: { kind: "task", rank: 1 },
				...root,
				children: [{ id: "A", title: "Alpha", status: "not-started" }],
			},
		],
	};
}

const store = () => useRoadmapStore.getState();
const fromTab = (schema: RoadmapSchema, baseRevision = store().agentRevision) =>
	syncFromTab({ docKey: FILE, baseRevision, schema });

beforeEach(() => {
	resetStore();
	useHistoryStore.getState().clear();
	store().loadSchema(plan(), FILE);
});

afterEach(resetStore);

describe("syncFromTab on the open document", () => {
	it("takes an edit built on the host's revision as a new tree", () => {
		const before = store();
		const edited = plan();
		edited.nodes[0].children?.push({
			id: "B",
			title: "Beta",
			status: "not-started",
		});
		expect(fromTab(edited)).toEqual({
			ok: true,
			revision: before.agentRevision + 1,
		});
		const after = store();
		expect(after.agentRevision).toBe(before.agentRevision + 1);
		expect(after.schema).toEqual({ ...edited, revision: 4 });
		expect(after.dataKey).toBe(String(Number(before.dataKey) + 1));
		expect([...after.nodeIndex.keys()]).toEqual(["R", "A", "B"]);
		expect(after.treeData?.children?.map((c) => c.name)).toEqual([
			"Alpha",
			"Beta",
		]);
		expect(useHistoryStore.getState().past).toEqual([]);
	});

	it("refuses an edit built on an older revision", () => {
		const edited = plan({ title: "Renamed" });
		expect(fromTab(edited, store().agentRevision - 1)).toEqual({
			ok: false,
			reason: "stale",
		});
		expect(store().schema).toEqual(plan());
	});

	it.each([
		["the tab's own revision counter", { ...plan(), revision: 41 }],
		[
			"key order the file does not keep",
			plan({ metadata: { size: 2, owner: "ann" } }),
		],
	])("has nothing to take when only %s differs", (_what, same) => {
		const before = store();
		// Whatever revision the tab built on: it is not behind.
		expect(fromTab(same, before.agentRevision - 1)).toEqual({
			ok: true,
			revision: before.agentRevision,
		});
		expect(store().schema).toBe(before.schema);
		expect(store().dataKey).toBe(before.dataKey);
	});

	it("takes a copy whose file would differ, even where the tab sees no edit", () => {
		// `plugin` is written as it is held, so its key order is part of the
		// file. The tab compares JSON values and would not send this alone.
		const reordered = plan({ plugin: { rank: 1, kind: "task" } });
		expect(sameContent(reordered, store().schema)).toBe(true);
		const before = store();
		expect(fromTab(reordered, before.agentRevision - 1)).toEqual({
			ok: false,
			reason: "stale",
		});
		expect(fromTab(reordered)).toEqual({
			ok: true,
			revision: before.agentRevision + 1,
		});
		expect(Object.keys(store().schema?.nodes[0].plugin as object)).toEqual([
			"rank",
			"kind",
		]);
	});
});
