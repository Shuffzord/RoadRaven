/** `roadraven-mcp plans [dir] [--once] [--out <file>]` */
import { resolve } from "node:path";
import { readers } from "./readers/index";
import type { PlanProblem } from "./types";
import { createPlanSync } from "./watch";

function report(problems: PlanProblem[]): void {
	for (const p of problems) console.error(`  ${p.path}: ${p.message}`);
}

const USAGE = `Usage: roadraven-mcp plans [dir] [--once] [--out <file.json>]
Keeps <dir>/.roadraven/plans.roadmap.json in step with the plan files other
tools wrote in <dir>. --once writes it and exits.`;

interface Options {
	root: string;
	out?: string;
	once: boolean;
}

/** The options, or null when the arguments ask for anything else. */
function parse(args: string[]): Options | null {
	const rest = [...args];
	const at = rest.indexOf("--out");
	const out = at >= 0 ? rest.splice(at, 2)[1] : undefined;
	const once = rest.includes("--once");
	const others = rest.filter((a) => a !== "--once");
	const known = others.length <= 1 && !others[0]?.startsWith("-");
	if (!known || (at >= 0 && !out)) return null;
	return { root: resolve(others[0] ?? "."), out: out && resolve(out), once };
}

function nothingFound(root: string): void {
	console.error(
		`No plan tasks found under ${root}. Looked for spec-kit, GSD, BMAD, Task Master, Backlog.md and markdown checklists.`,
	);
}

function start({ root, out, once }: Options): void {
	const plans = createPlanSync(root, readers, out);
	const first = plans.sync();
	report(first.problems);
	if (first.files === 0) nothingFound(root);
	else console.log(`${first.files} plan files -> ${plans.out}`);
	if (once) {
		if (first.files === 0) process.exitCode = 1;
		return;
	}
	console.log(
		first.files === 0
			? `Watching for the first task; then open ${plans.out} in RoadRaven. Ctrl+C stops.`
			: "Open that file in RoadRaven. Watching the plan files; Ctrl+C stops.",
	);
	plans.watch((problems, written) => {
		if (written) console.log(`${new Date().toLocaleTimeString()} updated`);
		report(problems);
	});
}

export function runPlans(args: string[]): void {
	const options = parse(args);
	if (!options) {
		console.log(USAGE);
		if (!args.includes("--help") && !args.includes("-h")) process.exitCode = 1;
		return;
	}
	try {
		start(options);
	} catch (err) {
		console.error(String(err));
		process.exitCode = 1;
	}
}
