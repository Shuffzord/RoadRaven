import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import {
	useHistoryStore,
	withoutHistory,
} from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

// v0.9.3 — a link edit made through updateNodeGit (the side panel) is one
// undo step that restores both node.git and the legacy metadata keys it
// removed; an agent's write (withoutHistory) never enters the history.
const store = () => useRoadmapStore.getState();
const history = () => useHistoryStore.getState();
const node = () => store().nodeIndex.get("n1") as RoadmapNode;
const linkOf = (n: RoadmapNode) => ({ git: n.git, metadata: n.metadata });

function seed(extra: Partial<RoadmapNode>): void {
	const schema: RoadmapSchema = {
		version: "1.0",
		title: "Git undo",
		nodes: [{ id: "n1", title: "Node", status: "not-started", ...extra }],
	};
	store().loadSchema(schema, "/tmp/git-undo.json");
	history().clear();
}

beforeEach(() => resetStore());
afterEach(() => {
	resetStore();
	history().clear();
});

describe("updateNodeGit — undo and redo", () => {
	it("restores the legacy metadata on undo and the migrated link on redo", () => {
		seed({ metadata: { branch: "feat/x", pr: "5", owner: "ann" } });
		const before = structuredClone(linkOf(node()));
		expect(store().updateNodeGit("n1", { pr: 6 })).toEqual({
			ok: true,
			changed: expect.arrayContaining(["git.pr", "metadata.pr"]),
		});
		const after = structuredClone(linkOf(node()));
		expect(after).toEqual({
			git: { branch: "feat/x", pr: 6 },
			metadata: { owner: "ann" },
		});
		expect(store().undo()).toBe("n1");
		expect(linkOf(node())).toEqual(before);
		expect(store().redo()).toBe("n1");
		expect(linkOf(node())).toEqual(after);
	});

	it("undoes an unlink", () => {
		seed({ git: { pr: 9, head: "abc1234" } });
		store().updateNodeGit("n1", null);
		expect(node().git).toBeUndefined();
		store().undo();
		expect(node().git).toEqual({ pr: 9, head: "abc1234" });
	});

	it("records nothing for a refused or unchanged write", () => {
		seed({ git: { pr: 9 } });
		store().updateNodeGit("n1", { pr: "x" });
		store().updateNodeGit("n1", { pr: 9 });
		expect(history().past).toHaveLength(0);
	});

	it("keeps an agent's write out of the history", () => {
		seed({ git: { pr: 9 } });
		withoutHistory(() => store().updateNodeGit("n1", { pr: 10 }));
		withoutHistory(() =>
			store().updateNodesBatch([{ nodeId: "n1", git: { pr: 11 } }]),
		);
		expect(history().past).toHaveLength(0);
		expect(node().git).toEqual({ pr: 11 });
	});
});

describe("updateNodeGit — undo keeps metadata written by others", () => {
	it("undo and redo keep a key an agent wrote after the edit", () => {
		seed({ metadata: { owner: "ann" } });
		store().updateNodeGit("n1", { pr: 6 });
		withoutHistory(() =>
			store().updateNodeMetadata("n1", { ...node().metadata, agentStep: 1 }),
		);
		store().undo();
		expect(linkOf(node())).toEqual({
			git: undefined,
			metadata: { owner: "ann", agentStep: 1 },
		});
		store().redo();
		expect(linkOf(node())).toEqual({
			git: { pr: 6 },
			metadata: { owner: "ann", agentStep: 1 },
		});
	});

	it("undo brings back only the legacy keys the edit removed", () => {
		seed({ metadata: { branch: "feat/x", pr: "5", owner: "ann" } });
		store().updateNodeGit("n1", { pr: 6 });
		withoutHistory(() =>
			store().updateNodeMetadata("n1", { ...node().metadata, agentStep: 1 }),
		);
		store().undo();
		expect(linkOf(node())).toEqual({
			git: undefined,
			metadata: { branch: "feat/x", pr: "5", owner: "ann", agentStep: 1 },
		});
		store().redo();
		expect(linkOf(node())).toEqual({
			git: { branch: "feat/x", pr: 6 },
			metadata: { owner: "ann", agentStep: 1 },
		});
	});

	it("an edit that changed no metadata stores none in its entry", () => {
		seed({ git: { pr: 9 }, metadata: { owner: "ann" } });
		store().updateNodeGit("n1", { pr: 10 });
		expect(history().past).toEqual([
			expect.objectContaining({
				kind: "git",
				before: { git: { pr: 9 } },
				after: { git: { pr: 10 } },
			}),
		]);
	});
});
