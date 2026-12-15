import { useId, useRef, useState } from "react";
import {
	type GitLinkPatch,
	readGitLink,
} from "../../../../../packages/core/src/gitLink";
import type {
	GitLink,
	RoadmapNode,
} from "../../../../../packages/core/src/schema";
import {
	LINK_BRANCH_LABEL,
	LINK_FIELD_ERRORS,
	LINK_HEAD_LABEL,
	LINK_PR_LABEL,
	LINK_SECTION_LABEL,
	LINK_UNLINK_LABEL,
} from "../lib/domContract";
import { useRoadmapStore } from "../store/roadmapStore";

type LinkField = keyof typeof LINK_FIELD_ERRORS;

const FIELDS: ReadonlyArray<{
	key: LinkField;
	label: string;
	placeholder: string;
}> = [
	{ key: "branch", label: LINK_BRANCH_LABEL, placeholder: "feat/my-change" },
	{ key: "pr", label: LINK_PR_LABEL, placeholder: "209" },
	{ key: "head", label: LINK_HEAD_LABEL, placeholder: "abc1234" },
];

const INPUT_CLASS =
	"w-full text-[12px] text-rv-text-primary bg-rv-bg-input border border-rv-border rounded-[6px] px-2 py-1 focus:border-rv-border-focus outline-none";

/** A link value as the field shows it. */
function shown(link: GitLink | undefined, key: LinkField): string {
	const value = link?.[key];
	return value === undefined ? "" : String(value);
}

/**
 * What a typed value sends to updateNodeGit: empty deletes the key; the
 * number field takes digits (a leading `#` allowed). Anything else goes as
 * typed, so the schema refuses it and the field shows why.
 */
function patchValue(key: LinkField, raw: string): unknown {
	const text = raw.trim();
	if (text === "") return null;
	if (key !== "pr") return text;
	const digits = text.replace(/^#/, "");
	return /^\d+$/.test(digits) ? Number(digits) : text;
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
 * The side panel's branch / pull request link (v0.9.3). Shows readGitLink, so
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
	const rows = [
		[LINK_BRANCH_LABEL, link?.branch],
		[LINK_PR_LABEL, link?.pr && `#${link.pr}`],
		[LINK_HEAD_LABEL, link?.head],
	].filter((row): row is [string, string] => !!row[1]);
	if (rows.length === 0) {
		return (
			<p className="text-[13px] text-rv-text-tertiary">
				No link for this node.
			</p>
		);
	}
	return (
		<div className="flex flex-col gap-1">
			{rows.map(([label, value]) => (
				<div key={label} className="flex items-center gap-2">
					<span className="text-[12px] text-rv-text-tertiary">{label}</span>
					<span className="text-[12px] text-rv-text-secondary font-mono truncate">
						{value}
					</span>
				</div>
			))}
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
		const refused = writeLink(
			nodeId,
			{ [key]: patchValue(key, draft) },
			onCommitted,
		);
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
	placeholder,
	value,
	error,
	onChange,
	onCommit,
	onCancel,
}: {
	label: string;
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
