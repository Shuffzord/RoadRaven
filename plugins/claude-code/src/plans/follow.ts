/** `serve` in a project folder: keep the view of other tools' plan files current. */
import { existsSync } from "node:fs";
import { openInHost } from "./open";
import { readers } from "./readers/index";
import type { PlanProblem } from "./types";
import { createPlanSync } from "./watch";

export interface Following {
	/** The view, when there is one to open now. */
	out?: string;
	stop(): void;
}

/**
 * Keeps `<dir>/.roadraven/plans.roadmap.json` in step, from the first task on.
 * Null when there is no folder, or its view cannot be written.
 */
export function followPlans(
	dir: string | null,
	say: (line: string) => void,
	open: (out: string) => unknown = openInHost,
): Following | null {
	if (!dir) return null;
	const report = (problems: PlanProblem[]) => {
		for (const p of problems) say(`  ${p.path}: ${p.message}`);
	};
	try {
		const plans = createPlanSync(dir, readers);
		const first = plans.sync();
		report(first.problems);
		let shown = first.files > 0;
		if (shown) say(`Following ${first.files} plan files in ${plans.out}`);
		const watching = plans.watch((problems) => {
			report(problems);
			if (shown || !existsSync(plans.out)) return;
			shown = true;
			say(`Following the plan files in ${plans.out}`);
			Promise.resolve(open(plans.out)).catch((err) =>
				say(`Open ${plans.out} from the File menu (${String(err)})`),
			);
		});
		return { out: shown ? plans.out : undefined, stop: watching.stop };
	} catch (err) {
		say(`Could not read the plan files in ${dir}: ${String(err)}`);
		return null;
	}
}
