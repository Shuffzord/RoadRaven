import { useShallow } from "zustand/react/shallow";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import type { GitLink } from "../../../../../packages/core/src/schema";
import { NODE_GIT_CHIP_ATTR, openPullRequestLabel } from "../lib/domContract";
import { electroview } from "../rpc";
import { useRoadmapStore } from "../store/roadmapStore";

/** The card's link line: `#` and the number when there is one, else the branch. */
export function gitChipText(link: GitLink | undefined): string | null {
	if (link?.pr) return `#${link.pr}`;
	return link?.branch ?? null;
}

/**
 * The pull request page, built from the repository and the number only (a
 * URL is never read from the file). Null without both: the repository of the
 * roadmap itself is not known until sync detects it.
 */
export function pullRequestUrl(link: GitLink | undefined): string | null {
	if (!link?.repo || !link.pr) return null;
	return `https://github.com/${link.repo}/pull/${link.pr}`;
}

/** What the chip renders; every field a string or null for useShallow. */
function readChip(
	nodeIndex: Map<string, { git?: GitLink; metadata?: Record<string, unknown> }>,
	nodeId: string | undefined,
): { text: string | null; url: string | null; label: string | null } {
	const node = nodeId ? nodeIndex.get(nodeId) : undefined;
	// Most nodes have neither: skip the legacy parse on every store update.
	const link = node?.git || node?.metadata ? readGitLink(node) : undefined;
	return {
		text: gitChipText(link),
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
function openExternal(url: string): void {
	electroview?.rpc?.request.openExternal({ url }).catch(() => {
		// Nothing to fall back to outside Electrobun.
	});
}

const CHIP_CLASS =
	"block max-w-full truncate mb-[6px] text-[11px] font-mono leading-[1.3] text-left";

/**
 * One line under the card title. Reads the store itself: an agent's write
 * mutates the node in place and bumps statusTick, which the card's own
 * props never see.
 */
export function NodeGitChip({ nodeId }: { nodeId: string | undefined }) {
	const { text, url, label } = useRoadmapStore(
		useShallow((s) => readChip(s.nodeIndex, nodeId)),
	);
	if (!text) return null;
	if (!url) {
		return (
			<span className={CHIP_CLASS} {...{ [NODE_GIT_CHIP_ATTR]: "" }}>
				{text}
			</span>
		);
	}
	return (
		<button
			type="button"
			// The card is the tree's one tab stop (roving tabindex), like the chevron.
			tabIndex={-1}
			className={`${CHIP_CLASS} hover:underline cursor-pointer bg-transparent border-0 p-0`}
			{...{ [NODE_GIT_CHIP_ATTR]: "" }}
			aria-label={label ?? undefined}
			title={url}
			onClick={(e) => {
				e.stopPropagation();
				openExternal(url);
			}}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			{text}
		</button>
	);
}
