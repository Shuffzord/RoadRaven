import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	NodeStatusSchema,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../core/src/schema";
import { classifyEventFrame } from "../../../src/bun/eventSchema";

const { setNodeAllowlist } = vi.hoisted(() => ({ setNodeAllowlist: vi.fn() }));

vi.mock("electrobun/view", () => ({
	Electroview: class {
		static defineRPC = () => ({});
		rpc = { request: { setNodeAllowlist } };
	},
}));

import { pushAllowlistFromStore } from "../../../src/mainview/rpc";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";

function roadmap(statusConfig?: RoadmapSchema["statusConfig"]): RoadmapSchema {
	return {
		version: "1.0",
		title: "T",
		...(statusConfig ? { statusConfig } : {}),
		nodes: [{ id: "a", title: "A", status: "not-started" }],
	};
}

/** Sends one event the way the app does: allowlist, classify, then apply. */
async function sendEvent(status: string) {
	await pushAllowlistFromStore();
	const [{ nodeIds, statusIds }] = setNodeAllowlist.mock.lastCall ?? [{}];
	const verdict = classifyEventFrame(
		{ nodeId: "a", status },
		{ nodeIds: new Set(nodeIds), statusIds: new Set(statusIds) },
	);
	if (verdict.ok) {
		useRoadmapStore
			.getState()
			.applyEventBatch([{ nodeId: "a", status, lastEventAt: 1 }]);
	}
	return verdict;
}

describe("statuses the Event API accepts", () => {
	beforeEach(() => setNodeAllowlist.mockClear());

	it("accepts a status the roadmap declares, and the roadmap can still be saved", async () => {
		useRoadmapStore.getState().loadSchema(
			roadmap([
				{ id: "not-started", label: "Not Started" },
				{ id: "in-review", label: "In review", category: "active" },
			]),
			"/r.json",
		);

		expect(await sendEvent("in-review")).toEqual({ ok: true });
		const { schema } = useRoadmapStore.getState();
		expect(schema?.nodes[0].status).toBe("in-review");
		expect(RoadmapSchemaSchema.safeParse(schema).success).toBe(true);
	});

	it("refuses a status the roadmap does not declare", async () => {
		useRoadmapStore.getState().loadSchema(
			roadmap([
				{ id: "not-started", label: "Not Started" },
				{ id: "in-review", label: "In review", category: "active" },
			]),
			"/r.json",
		);

		expect(await sendEvent("in-progress")).toEqual({
			ok: false,
			error: "invalid_status",
		});
	});

	it.each(
		NodeStatusSchema.options,
	)("accepts %s when the file has no statusConfig", async (status) => {
		useRoadmapStore.getState().loadSchema(roadmap(), "/r.json");
		expect(await sendEvent(status)).toEqual({ ok: true });
	});
});
