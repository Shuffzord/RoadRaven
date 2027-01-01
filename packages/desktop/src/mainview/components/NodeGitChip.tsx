import { useShallow } from "zustand/react/shallow";
import {
	pullRequestUrl,
	readGitLink,
} from "../../../../../packages/core/src/gitLink";
import type { GitLink } from "../../../../../packages/core/src/schema";
import { TEXT_NODE_TOKEN } from "../../../../../shared/themeContract";
import {
	LINK_PR_OPEN_HINT,
	NODE_GIT_CHIP_ATTR,
	openPullRequestLabel,
} from "../lib/domContract";
import { electroview } from "../rpc";
import { useRoadmapStore } from "../store/roadmapStore";
import { useUiStore } from "../store/uiStore";

/** The card's link line: `#` and the number when there is one, else the branch. */
export function gitChipText(link: GitLink | undefined): string | null {
	if (link?.pr) return `#${link.pr}`;
	return link?.branch ?? null;
}

/** What the chip renders; every field a primitive or null for useShallow. */
function readChip(
	nodeIndex: Map<string, { git?: GitLink; metadata?: Record<string, unknown> }>,
	nodeId: string | undefined,
): {
	text: string | null;
	isPr: boolean;
	url: string | null;
	label: string | null;
} {
	const node = nodeId ? nodeIndex.get(nodeId) : undefined;
	// Most nodes have neither: skip the legacy parse on every store update.
	const link = node?.git || node?.metadata ? readGitLink(node) : undefined;
	return {
		text: gitChipText(link),
		isPr: !!link?.pr,
		url: pullRequestUrl(link),
		label: pullRequestLabel(link),
	};
}

function pullRequestLabel(link: GitLink | undefined): string | null {
	return link?.repo && link.pr
		? openPullRequestLabel(link.repo, link.pr)
		: null;
}

/** The app's one way out to the browser (bun side accepts https only). */
export function openExternal(url: string): void {
	// A shared roadmap is shown without an app behind the page.
	if (useUiStore.getState().readOnly) {
		window.open(url, "_blank", "noopener,noreferrer");
		return;
	}
	electroview?.rpc?.request.openExternal({ url }).catch(() => {
		// Nothing to fall back to outside Electrobun.
	});
}

/** The GitHub mark (octicon mark-github), in the text colour. */
export function GitHubMark({ size }: { size: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 16 16"
			fill="currentColor"
			// On a card the mark sits inside a react-d3-tree node group, whose
			// black 2px stroke it would inherit and disappear under.
			stroke="none"
			aria-hidden="true"
			className="shrink-0"
		>
			<path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
		</svg>
	);
}

const CHIP_CLASS =
	"block max-w-full truncate mb-[6px] text-[11px] font-mono leading-[1.3] text-left";

// A sibling of the status chip: tinted background, a visible border, fully
// round ends. Sized to be found at a glance: at most 7px taller than the
// plain line.
const PILL_CLASS =
	"flex w-fit max-w-full items-center gap-[6px] mb-[6px] px-[9px] py-[1px] rounded-[11px] border border-[color:var(--rv-accent-border)] bg-[var(--rv-accent-muted)] text-[13px] font-semibold leading-[1.3] text-left";

// Card ink, not chrome ink: reads on the light-card themes too.
const PILL_STYLE = { color: `var(${TEXT_NODE_TOKEN}, var(--rv-text-primary))` };

/**
 * One line under the card title: a pill with the GitHub mark and `#n` for a
 * pull request (a button when the repository is known), else the branch.
 * Reads the store itself: an agent's write mutates the node in place and
 * bumps statusTick, which the card's own props never see.
 */
export function NodeGitChip({ nodeId }: { nodeId: string | undefined }) {
	const { text, isPr, url, label } = useRoadmapStore(
		useShallow((s) => readChip(s.nodeIndex, nodeId)),
	);
	if (!text) return null;
	if (!isPr) {
		return (
			<span className={CHIP_CLASS} {...{ [NODE_GIT_CHIP_ATTR]: "" }}>
				{text}
			</span>
		);
	}
	const content = (
		<>
			<GitHubMark size={16} />
			<span className="truncate">{text}</span>
		</>
	);
	if (!url) {
		return (
			<span
				// Dimmed: it cannot be opened until the repository is known.
				className={`${PILL_CLASS} opacity-90`}
				style={PILL_STYLE}
				title={LINK_PR_OPEN_HINT}
				{...{ [NODE_GIT_CHIP_ATTR]: "" }}
			>
				{content}
			</span>
		);
	}
	return (
		<button
			type="button"
			// The card is the tree's one tab stop (roving tabindex), like the chevron.
			tabIndex={-1}
			className={`${PILL_CLASS} cursor-pointer hover:border-[color:var(--rv-accent)] hover:bg-[color-mix(in_srgb,var(--rv-accent)_30%,transparent)]`}
			style={PILL_STYLE}
			{...{ [NODE_GIT_CHIP_ATTR]: "" }}
			aria-label={label ?? undefined}
			title={url}
			onClick={(e) => {
				e.stopPropagation();
				openExternal(url);
			}}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			{content}
		</button>
	);
}
