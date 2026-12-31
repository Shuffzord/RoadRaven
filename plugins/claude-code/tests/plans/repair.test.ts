import {
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanRoadmap } from "../../src/plans/build";
import { readers } from "../../src/plans/readers/index";
import { createPlanSync } from "../../src/plans/watch";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "repair-"));
	writeFileSync(join(dir, "TODO.md"), "- [ ] first\n  a note\n");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const step = (view: PlanRoadmap) =>
	view.nodes[0].children?.[0].children?.[0].children?.[0] as NonNullable<
		PlanRoadmap["nodes"][number]["children"]
	>[number];

/** Edit the view as another program would, then watch for `ms`. */
async function afterEdit(edit: (view: PlanRoadmap) => void, ms = 6000) {
	const sync = createPlanSync(dir, readers);
	sync.sync();
	const made = readFileSync(sync.out, "utf-8");
	const view = JSON.parse(made) as PlanRoadmap;
	edit(view);
	writeFileSync(sync.out, JSON.stringify(view));
	const writes = vi.fn();
	const watching = sync.watch((_, written) => written && writes());
	await new Promise((r) => setTimeout(r, ms));
	watching.stop();
	return { made, now: readFileSync(sync.out, "utf-8"), writes, out: sync.out };
}

describe("repairing an edited view", () => {
	const EDITS: [string, (view: PlanRoadmap) => void][] = [
		[
			"a note",
			(v) => {
				step(v).notes = "changed";
			},
		],
		[
			"a type",
			(v) => {
				step(v).type = "gate";
			},
		],
		[
			"a file to edit",
			(v) => {
				step(v).metadata = { source: "other.md" };
			},
		],
		[
			"a status label",
			(v) => {
				v.statusConfig[0].label = "Changed";
			},
		],
	];

	it.each(EDITS)(
		"puts back %s, in one rewrite",
		async (_, edit) => {
			const r = await afterEdit(edit);
			expect(r.now).toBe(r.made);
			expect(r.writes).toHaveBeenCalledTimes(1);
		},
		10_000,
	);

	it("leaves what only the app adds or reorders", async () => {
		const r = await afterEdit((v) => {
			Object.assign(v, { revision: 7 });
			Object.assign(step(v), {
				updatedAt: "2026-01-01T00:00:00.000Z",
				createdAt: "2026-01-01T00:00:00.000Z",
			});
		}, 3000);
		expect(r.writes).not.toHaveBeenCalled();
		expect(r.now).toContain("updatedAt");
		expect(statSync(r.out).size).toBeGreaterThan(0);
	}, 8000);
});
