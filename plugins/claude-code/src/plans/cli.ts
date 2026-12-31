/** `roadraven-mcp plans [dir] [--once] [--out <file>]` */
import { resolve } from "node:path";
import { readers } from "./readers/index";
import type { PlanProblem } from "./types";
import { createPlanSync } from "./watch";

function report(problems: PlanProblem[]): void {
	for (const p of problems) console.error(`  skipped ${p.path}: ${p.message}`);
}

function parse(args: string[]): { root: string; out?: string; once: boolean } {
	const rest = [...args];
	const at = rest.indexOf("--out");
	const out = at >= 0 ? rest.splice(at, 2)[1] : undefined;
	const dir = rest.find((a) => !a.startsWith("--"));
	return {
		root: resolve(dir ?? "."),
		out: out && resolve(out),
		once: rest.includes("--once"),
	};
}

function nothingFound(root: string): void {
	console.error(
		`No plan files found under ${root}. Looked for spec-kit, GSD, BMAD, Task Master, Backlog.md and markdown checklists.`,
	);
	process.exitCode = 1;
}

export function runPlans(args: string[]): void {
	const { root, out, once } = parse(args);
	const plans = createPlanSync(root, readers, out);
	const first = plans.sync();
	if (first.files === 0) {
		nothingFound(root);
		return;
	}
	console.log(`${first.files} plan files -> ${plans.out}`);
	report(first.problems);
	if (once) return;
	console.log(
		"Open that file in RoadRaven. Watching the plan files; Ctrl+C stops.",
	);
	plans.watch((problems) => {
		console.log(`${new Date().toLocaleTimeString()} updated`);
		report(problems);
	});
}
