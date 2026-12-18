import type { GitLink, RoadmapNode } from "./schema.ts";
import { GitLinkSchema } from "./schema.ts";

type LinkSource = Pick<RoadmapNode, "git" | "metadata">;

const PR_URL =
	/^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)(?:[/?#].*)?$/i;

const { repo, branch, pr, head } = GitLinkSchema.shape;

function parsePr(value: unknown): number | undefined {
	const isNumeric = typeof value === "string" && /^\d+$/.test(value);
	return pr.safeParse(isNumeric ? Number(value) : value).data;
}

function parsePrUrl(value: unknown): Pick<GitLink, "repo" | "pr"> {
	const match = typeof value === "string" ? PR_URL.exec(value) : null;
	const number = parsePr(match?.[2]);
	return number ? { repo: repo.safeParse(match?.[1]).data, pr: number } : {};
}

/**
 * The pull request page, built from the repository and the number only (a
 * URL is never stored or opened as typed). Null without both.
 */
export function pullRequestUrl(link: GitLink | undefined): string | null {
	if (!link?.repo || !link.pr) return null;
	return `https://github.com/${link.repo}/pull/${link.pr}`;
}

/**
 * The side panel's Pull request field as a link write: a GitHub pull request
 * link sets repo and pr, a number (a leading `#` allowed) sets pr only, empty
 * clears both. Null when the text is neither.
 */
export function pullRequestPatch(text: string): GitLinkPatch | null {
	const value = text.trim();
	if (value === "") return { repo: null, pr: null };
	const fromUrl = parsePrUrl(value);
	if (fromUrl.repo && fromUrl.pr) return fromUrl;
	const number = parsePr(value.replace(/^#/, ""));
	return number === undefined ? null : { pr: number };
}

/** Hand-typed values: an unusable one is skipped, the others still count. */
function readLegacyLink(metadata: Record<string, unknown>): GitLink {
	const fromUrl = parsePrUrl(metadata.pr_url);
	const number = parsePr(metadata.pr) ?? fromUrl.pr;
	return {
		// A URL for another pull request says nothing reliable about the repo.
		repo: number === fromUrl.pr ? fromUrl.repo : undefined,
		branch: branch.safeParse(metadata.branch).data,
		pr: number,
		head: head.safeParse(metadata.head).data,
	};
}

/** The legacy keys whose values readLegacyLink put into the link. */
function readLegacyKeys(metadata: Record<string, unknown>): Set<string> {
	const link = readLegacyLink(metadata);
	const urlPr = parsePrUrl(metadata.pr_url).pr;
	const read = {
		branch: link.branch !== undefined,
		pr: parsePr(metadata.pr) !== undefined,
		pr_url: urlPr !== undefined && urlPr === link.pr,
		head: link.head !== undefined,
	};
	return new Set(
		Object.keys(read).filter((key) => read[key as keyof typeof read]),
	);
}

/**
 * The node's branch / pull request link: `node.git` when present, else the
 * legacy metadata keys. Undefined when neither holds anything usable.
 */
export function readGitLink(node: LinkSource): GitLink | undefined {
	const link = node.git ?? readLegacyLink(node.metadata ?? {});
	const entries = Object.entries(link).filter(([, v]) => v !== undefined);
	return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** A write to a node's link: a null value deletes that key. */
export type GitLinkPatch = Partial<
	Record<"repo" | "branch" | "pr" | "head", unknown>
>;

export type GitLinkWrite =
	| {
			ok: true;
			git: GitLink | undefined;
			metadata: Record<string, unknown> | undefined;
	  }
	| { ok: false; field: string; value: unknown };

/**
 * The node's link and metadata after `patch` (null removes the link). The
 * patch lands on readGitLink(node), so a link held only in legacy metadata
 * keeps its values. Fails on the first value GitLinkSchema refuses, named as
 * `git.<key>`.
 *
 * Metadata rule: a legacy key is removed only when its value was read into
 * the link — the node has no `git` (so the link came from metadata) and the
 * value is part of the link read from it (a pr_url naming another pull request
 * than pr is not). Every other key, including a legacy-named key with an
 * unusable value or one on a node that already has `git`, stays as it was.
 */
export function applyGitPatch(
	node: LinkSource,
	patch: GitLinkPatch | null,
): GitLinkWrite {
	const next: Record<string, unknown> =
		patch === null ? {} : { ...readGitLink(node) };
	for (const [key, value] of Object.entries(patch ?? {})) {
		if (value === null) delete next[key];
		else next[key] = value;
	}
	const parsed = GitLinkSchema.safeParse(next);
	if (!parsed.success) {
		const key = String(parsed.error.issues[0].path[0]);
		return { ok: false, field: `git.${key}`, value: next[key] };
	}
	const read = node.git
		? new Set<string>()
		: readLegacyKeys(node.metadata ?? {});
	const metadata =
		node.metadata &&
		Object.fromEntries(
			Object.entries(node.metadata).filter(([k]) => !read.has(k)),
		);
	return { ok: true, git: readGitLink({ git: parsed.data }), metadata };
}
