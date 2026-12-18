import { useId, useRef, useState } from "react";
import {
	type GitLinkPatch,
	pullRequestPatch,
	pullRequestUrl,
	readGitLink,
} from "../../../../../packages/core/src/gitLink";
import type {
	GitLink,
	RoadmapNode,
} from "../../../../../packages/core/src/schema";
import {
	LINK_BRANCH_LABEL,
	LINK_BRANCH_OPTIONAL,
	LINK_BRANCH_PLACEHOLDER,
	LINK_FIELD_ERRORS,
	LINK_PR_LABEL,
	LINK_PR_OPEN_HINT,
	LINK_PR_PLACEHOLDER,
	LINK_SECTION_LABEL,
	LINK_UNLINK_LABEL,
	openPullRequestLabel,
} from "../lib/domContract";
import { useRoadmapStore } from "../store/roadmapStore";
import { GitHubMark, openExternal } from "./NodeGitChip";

type LinkField = keyof typeof LINK_FIELD_ERRORS;

const FIELDS: ReadonlyArray<{
	key: LinkField;
	label: string;
	placeholder: string;
	optional?: boolean;
}> = [
	{ key: "pr", label: LINK_PR_LABEL, placeholder: LINK_PR_PLACEHOLDER },
	{
		key: "branch",
		label: LINK_BRANCH_LABEL,
		placeholder: LINK_BRANCH_PLACEHOLDER,
		optional: true,
	},
];

const INPUT_CLASS =
	"w-full text-[12px] text-rv-text-primary bg-rv-bg-input border border-rv-border rounded-[6px] px-2 py-1 focus:border-rv-border-focus outline-none";

/** A link value as the field shows it: the full link when it can be built. */
function shown(link: GitLink | undefined, key: LinkField): string {
	if (key === "pr") return pullRequestUrl(link) ?? String(link?.pr ?? "");
	return link?.branch ?? "";
}

/**
 * What a typed value sends to updateNodeGit (empty deletes): the Pull request
 * field goes through pullRequestPatch, null when it refuses the text; a branch
 * goes as typed, so the schema refuses it and the field shows why.
 */
function patchFor(key: LinkField, raw: string): GitLinkPatch | null {
	if (key === "pr") return pullRequestPatch(raw);
	const text = raw.trim();
	return { branch: text === "" ? null : text };
}

function without<T extends object>(record: T, key: keyof T): T {
	const next = { ...record };
	delete next[key];
	return next;
}

interface LinkSectionProps {
	node: RoadmapNode;
	isEditing: boolean;
	/** After a write that changed something. */
	onCommitted: () => void;
}

/**
 * The side panel's pull request / branch link (v0.9.3). Shows readGitLink, so
 * a node with only legacy metadata keys shows them too; every write goes
 * through updateNodeGit (the store's one link writer, undoable from here).
 */
export function LinkSection({
	node,
	isEditing,
	onCommitted,
}: LinkSectionProps) {
	const link = readGitLink(node);
	return (
		<section aria-label={LINK_SECTION_LABEL} className="mb-4">
			{isEditing ? (
				<LinkEditor nodeId={node.id} link={link} onCommitted={onCommitted} />
			) : (
				<LinkPreview link={link} />
			)}
		</section>
	);
}

function LinkPreview({ link }: { link: GitLink | undefined }) {
	if (!link?.pr && !link?.branch) {
		return (
			<p className="text-[13px] text-rv-text-tertiary">
				No link for this node.
			</p>
		);
	}
	return (
		<div className="flex flex-col gap-1">
			{link.pr && <PullRequestRow repo={link.repo} pr={link.pr} />}
			{link.branch && (
				<div className="flex items-center gap-2">
					<span className="text-[12px] text-rv-text-tertiary">
						{LINK_BRANCH_LABEL}
					</span>
					<span className="text-[12px] text-rv-text-secondary font-mono truncate">
						{link.branch}
					</span>
				</div>
			)}
		</div>
	);
}

/** Opens the pull request when its repository is known, else says how to. */
function PullRequestRow({
	repo,
	pr,
}: {
	repo: string | undefined;
	pr: number;
}) {
	const url = pullRequestUrl({ repo, pr });
	return (
		<div>
			<div className="flex items-center gap-2 min-w-0">
				<span className="text-[12px] text-rv-text-tertiary shrink-0">
					{LINK_PR_LABEL}
				</span>
				{url && repo ? (
					<button
						type="button"
						aria-label={openPullRequestLabel(repo, pr)}
						title={url}
						onClick={() => openExternal(url)}
						className="inline-flex items-center gap-1 min-w-0 text-[12px] font-mono text-rv-text-primary hover:underline cursor-pointer"
					>
						<GitHubMark size={12} />
						<span className="truncate">{`${repo}#${pr}`}</span>
					</button>
				) : (
					<span className="text-[12px] text-rv-text-secondary font-mono">
						{`#${pr}`}
					</span>
				)}
			</div>
			{!url && (
				<p className="text-[11px] text-rv-text-tertiary">{LINK_PR_OPEN_HINT}</p>
			)}
		</div>
	);
}

/** Write through the store: null when written, else the refused field. */
function writeLink(
	nodeId: string,
	patch: GitLinkPatch | null,
	onCommitted: () => void,
): LinkField | null {
	const result = useRoadmapStore.getState().updateNodeGit(nodeId, patch);
	if (!result.ok) return result.field.replace(/^git\./, "") as LinkField;
	if (result.changed.length > 0) onCommitted();
	return null;
}

function LinkEditor({
	nodeId,
	link,
	onCommitted,
}: {
	nodeId: string;
	link: GitLink | undefined;
	onCommitted: () => void;
}) {
	// Only what the user is typing; a field without a draft shows the store,
	// so an undo or an agent's write appears at once.
	const [drafts, setDrafts] = useState<Partial<Record<LinkField, string>>>({});
	const [errors, setErrors] = useState<Partial<Record<LinkField, string>>>({});
	// Escape leaves edit mode; the blur that may follow must not commit.
	const cancelling = useRef(false);

	const commit = (key: LinkField) => {
		const draft = drafts[key];
		if (cancelling.current || draft === undefined) {
			cancelling.current = false;
			return;
		}
		const patch = patchFor(key, draft);
		const refused = patch ? writeLink(nodeId, patch, onCommitted) : key;
		if (refused) {
			setErrors((e) => ({ ...e, [refused]: LINK_FIELD_ERRORS[refused] }));
			return;
		}
		setDrafts((d) => without(d, key));
		setErrors((e) => without(e, key));
	};

	const unlink = () => {
		writeLink(nodeId, null, onCommitted);
		setDrafts({});
		setErrors({});
	};

	return (
		<div className="flex flex-col gap-2">
			{FIELDS.map((field) => (
				<LinkInput
					key={field.key}
					label={field.label}
					optional={field.optional}
					placeholder={field.placeholder}
					value={drafts[field.key] ?? shown(link, field.key)}
					error={errors[field.key]}
					onChange={(value) => setDrafts((d) => ({ ...d, [field.key]: value }))}
					onCommit={() => commit(field.key)}
					onCancel={() => {
						cancelling.current = true;
					}}
				/>
			))}
			<button
				type="button"
				onClick={unlink}
				disabled={!link}
				className="inline-flex items-center gap-1 text-[11px] text-rv-text-secondary hover:text-rv-text-primary self-start disabled:opacity-40 disabled:hover:text-rv-text-secondary"
			>
				{LINK_UNLINK_LABEL}
			</button>
		</div>
	);
}

/** One labelled field; Enter and blur commit, Escape cancels (edit mode ends). */
function LinkInput({
	label,
	optional,
	placeholder,
	value,
	error,
	onChange,
	onCommit,
	onCancel,
}: {
	label: string;
	optional?: boolean;
	placeholder: string;
	value: string;
	error: string | undefined;
	onChange: (value: string) => void;
	onCommit: () => void;
	onCancel: () => void;
}) {
	const errorId = useId();
	return (
		<div>
			<span className="block text-[11px] text-rv-text-tertiary mb-0.5">
				{label}
				{optional && (
					<span className="ml-1 italic opacity-70">{LINK_BRANCH_OPTIONAL}</span>
				)}
			</span>
			<input
				type="text"
				value={value}
				placeholder={placeholder}
				aria-label={label}
				aria-invalid={error ? true : undefined}
				aria-describedby={error ? errorId : undefined}
				onChange={(e) => onChange(e.target.value)}
				onBlur={onCommit}
				onKeyDown={(e) => {
					if (e.key === "Enter") onCommit();
					else if (e.key === "Escape") onCancel();
				}}
				className={`${INPUT_CLASS} font-mono`}
			/>
			{error && (
				<p
					id={errorId}
					role="alert"
					className="mt-0.5 text-[11px] text-rv-status-blocked"
				>
					{error}
				</p>
			)}
		</div>
	);
}
