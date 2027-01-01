import { useState } from "react";
import {
	checkOf,
	type NodeCheck,
} from "../../../../../packages/core/src/check";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import {
	categoryOf,
	isDone,
} from "../../../../../packages/core/src/statusCategory";
import {
	type CheckState,
	commandText,
	shownArg,
} from "../../../../../shared/checks";
import { isGeneratedView } from "../../planView";
import { type CheckForm, checkToForm, formToCheck } from "../lib/checkForm";
import {
	approveChecks,
	pickCheckFolder,
	refreshProof,
	runChecks,
	startedCheck,
} from "../lib/checks";
import {
	CHECK_ALLOW_LABEL,
	CHECK_PICK_FOLDER_LABEL,
	CHECK_REMOVE_LABEL,
	CHECK_RUN_LABEL,
	CHECK_SAVE_LABEL,
	CHECK_SECTION_LABEL,
} from "../lib/domContract";
import { proofText, TESTS_CORRECTED } from "../lib/proofText";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";
import { useUiStore } from "../store/uiStore";
import { MenuSelect } from "./MenuSelect";

const FIELDS: ReadonlyArray<{
	key: Exclude<keyof CheckForm, "pr">;
	label: string;
	placeholder: string;
}> = [
	{ key: "command", label: "Command", placeholder: "bun run test" },
	{ key: "cwd", label: "In folder", placeholder: "the project" },
	{
		key: "changed",
		label: "Files that must change",
		placeholder: "src/**, lib/*.ts",
	},
	{
		key: "unchanged",
		label: "Files that must not change",
		placeholder: "tests/acceptance/**",
	},
	{
		key: "landedOn",
		label: "Commit has landed on",
		placeholder: "origin/main",
	},
];

const PR_OPTIONS = [
	{ value: "", label: "Not needed" },
	{ value: "merged", label: "Merged" },
	{ value: "checks-passed", label: "Checks passed" },
];

const INPUT_CLASS =
	"w-full text-[12px] font-mono text-rv-text-primary bg-rv-bg-input border border-rv-border rounded-[6px] px-2 py-1 focus:border-rv-border-focus outline-none";
const BUTTON_CLASS =
	"text-[12px] text-rv-text-primary bg-rv-bg-hover border border-rv-border rounded-[6px] px-2 py-1 disabled:opacity-40";
const LABEL_CLASS = "block text-[11px] text-rv-text-tertiary mb-0.5";

/** The conditions of a check: what each is about, and its value. */
function conditions(check: NodeCheck): [string, string][] {
	const { files, landedOn, pr } = check;
	const all: [string, string | undefined][] = [
		["Runs", check.run && commandText(check)],
		["Must change", files?.changed?.join(", ")],
		["Must not change", files?.unchanged?.join(", ")],
		["Commit is on", landedOn],
		["Pull request", pr?.replace("-", " ")],
	];
	return all.filter((line): line is [string, string] => !!line[1]);
}

/** The side panel's check: what it is, where it stands, and changing it. */
export function CheckSection({
	node,
	isEditing,
}: {
	node: RoadmapNode;
	isEditing: boolean;
}) {
	const inView = useRoadmapStore((s) => isGeneratedView(s.schema));
	const check = checkOf(node);
	return (
		<section aria-label={CHECK_SECTION_LABEL} className="mb-4">
			{inView && !check ? (
				<p className="text-[13px] text-rv-text-tertiary">
					This is a view of another tool's plan files. A check cannot stay on
					it.
				</p>
			) : isEditing ? (
				<CheckEditor nodeId={node.id} check={check} />
			) : check ? (
				<CheckView node={node} check={check} />
			) : (
				<p className="text-[13px] text-rv-text-tertiary">
					No check: done means somebody said so.
				</p>
			)}
		</section>
	);
}

function CheckView({ node, check }: { node: RoadmapNode; check: NodeCheck }) {
	const state = useProofStore((s) => s.states[node.id]);
	const readOnly = useUiStore((s) => s.readOnly);
	return (
		<div className="flex flex-col gap-1.5 text-[12px] text-rv-text-secondary">
			{conditions(check).map(([label, value]) => (
				<div key={label}>
					<span className={LABEL_CLASS}>{label}</span>
					<code className="[overflow-wrap:anywhere] text-rv-text-primary">
						{value}
					</code>
				</div>
			))}
			{check.corrections?.map(({ commit, files, reason }) => (
				<div key={commit}>
					<span className={LABEL_CLASS}>
						{`${TESTS_CORRECTED} at ${commit.slice(0, 7)}`}
					</span>
					<span className="[overflow-wrap:anywhere] text-rv-text-primary">
						{reason}
					</span>
					<code className="block [overflow-wrap:anywhere]">
						{files.map(shownArg).join(", ")}
					</code>
				</div>
			))}
			{state &&
				(readOnly ? (
					<RecordedResult state={state} />
				) : (
					<CheckResult node={node} state={state} />
				))}
		</div>
	);
}

const RECORDED: Partial<
	Record<CheckState["state"], (commit: string) => string>
> = {
	passed: (commit) => `Passed${commit}, as recorded by the sender`,
	failed: (commit) => `Failed${commit}, as recorded by the sender`,
	stale: (commit) =>
		`Passed${commit}, as recorded by the sender. The project has changed since.`,
	accepted: () => "Accepted by the sender without a passing check",
};

/** The sender's result on a shared roadmap: nothing runs there. */
function RecordedResult({ state }: { state: CheckState }) {
	const result = RECORDED[state.state];
	if (!result)
		return (
			<span role="status">
				The sender has no result for this check. Checks do not run in this view.
			</span>
		);
	const commit = state.commit ? ` at commit ${state.commit.slice(0, 7)}` : "";
	return (
		<>
			<span role="status" className="font-semibold text-rv-text-primary">
				{result(commit)}
			</span>
			{state.at && <span>{new Date(state.at).toLocaleString()}</span>}
		</>
	);
}

function CheckResult({
	node,
	state,
}: {
	node: RoadmapNode;
	state: CheckState;
}) {
	const done = useRoadmapStore((s) => isDone(s.schema ?? {}, node.status));
	const run = async () => {
		const result = runChecks([node.id], 0, true);
		await result;
		await refreshProof();
	};
	return (
		<>
			<span role="status" className="font-semibold text-rv-text-primary">
				{proofText(state, done).text}
				{state.tries ? `, on try ${state.tries}` : ""}
				{state.at ? ` · ${new Date(state.at).toLocaleString()}` : ""}
			</span>
			{state.reason && (
				<span className="break-words inline-block">{state.reason}</span>
			)}
			{state.state === "failed" && state.output && (
				<pre className="max-h-[160px] overflow-auto rounded-[6px] bg-rv-bg-input p-2 text-[11px] whitespace-pre-wrap break-all">
					{state.output}
				</pre>
			)}
			<div className="flex gap-2">
				{state.state === "needs-approval" && (
					<button
						type="button"
						className={BUTTON_CLASS}
						onClick={() => void approveChecks([node.id])}
					>
						{CHECK_ALLOW_LABEL}
					</button>
				)}
				{/^(stale|failed|not-run|running)$/.test(state.state) && (
					<button
						type="button"
						className={BUTTON_CLASS}
						disabled={state.state === "running"}
						onClick={() => void run()}
					>
						{CHECK_RUN_LABEL}
					</button>
				)}
				{state.needsFolder && (
					<button
						type="button"
						className={BUTTON_CLASS}
						onClick={() => void pickCheckFolder()}
					>
						{CHECK_PICK_FOLDER_LABEL}
					</button>
				)}
			</div>
		</>
	);
}

/** Write a check, or remove it with null; a started node counts from now. */
async function writeCheck(nodeId: string, check: NodeCheck | null) {
	const { nodeIndex, schema, updateNodesBatch } = useRoadmapStore.getState();
	const node = nodeIndex.get(nodeId);
	if (!node) return;
	const open = categoryOf(schema ?? {}, node.status) === "open";
	const next =
		check && !open
			? await startedCheck(
					{
						...check,
						base: checkOf(node)?.base,
						corrections: checkOf(node)?.corrections,
						startedUnder: checkOf(node)?.startedUnder,
					},
					node.git?.branch,
				)
			: check;
	updateNodesBatch([{ nodeId, check: next }]);
	await refreshProof();
}

function CheckEditor({
	nodeId,
	check,
}: {
	nodeId: string;
	check: NodeCheck | undefined;
}) {
	const [form, setForm] = useState(() => checkToForm(check));
	const [error, setError] = useState<string | null>(null);
	const set = (key: keyof CheckForm, value: string) =>
		setForm((f) => ({ ...f, [key]: value }));
	const save = () => {
		const next = formToCheck(form);
		if (typeof next === "string") return setError(next);
		setError(null);
		const timeout = check?.timeoutSec;
		void writeCheck(nodeId, timeout ? { ...next, timeoutSec: timeout } : next);
	};
	const remove = () => {
		setForm(checkToForm(undefined));
		setError(null);
		void writeCheck(nodeId, null);
	};
	return (
		<div className="flex flex-col gap-2">
			{FIELDS.map(({ key, label, placeholder }) => (
				<div key={key}>
					<span className={LABEL_CLASS}>{label}</span>
					<input
						type="text"
						aria-label={label}
						value={form[key]}
						placeholder={placeholder}
						onChange={(e) => set(key, e.target.value)}
						className={INPUT_CLASS}
					/>
				</div>
			))}
			<div>
				<span className={LABEL_CLASS}>Linked pull request</span>
				<MenuSelect
					label="Linked pull request"
					value={form.pr}
					options={PR_OPTIONS}
					onChange={(value) => set("pr", value)}
					className={INPUT_CLASS}
				/>
			</div>
			{error && (
				<p role="alert" className="text-[11px] text-rv-status-blocked">
					{error}
				</p>
			)}
			<div className="flex gap-2">
				<button type="button" className={BUTTON_CLASS} onClick={save}>
					{CHECK_SAVE_LABEL}
				</button>
				<button
					type="button"
					className={BUTTON_CLASS}
					disabled={!check}
					onClick={remove}
				>
					{CHECK_REMOVE_LABEL}
				</button>
			</div>
		</div>
	);
}
