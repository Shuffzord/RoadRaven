/** `serve` in a folder with another tool's plan files: keep their view current. */
import { readers } from "./readers/index";
import { createPlanSync } from "./watch";

/**
 * Writes `<dir>/.roadraven/plans.roadmap.json` and keeps it in step. Null, and
 * nothing written, when there is no folder or no plan file in it.
 */
export function followPlans(
	dir: string | null,
	say: (line: string) => void,
): { out: string; stop(): void } | null {
	if (!dir) return null;
	try {
		const plans = createPlanSync(dir, readers);
		const first = plans.sync();
		if (first.files === 0) return null;
		for (const p of first.problems) say(`  skipped ${p.path}: ${p.message}`);
		say(`Following ${first.files} plan files in ${plans.out}`);
		return { out: plans.out, stop: plans.watch(() => undefined).stop };
	} catch (err) {
		say(`Could not read the plan files in ${dir}: ${String(err)}`);
		return null;
	}
}
