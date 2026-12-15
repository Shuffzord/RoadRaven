import type { GitLink, RoadmapNode } from "./schema.ts";
import { GitLinkSchema } from "./schema.ts";

type LinkSource = Pick<RoadmapNode, "git" | "metadata">;

/** Metadata keys that held the link before nodes had a `git` field. */
const LEGACY_KEYS = ["branch", "pr", "head", "pr_url"] as const;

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

/**
 * The node's branch / pull request link: `node.git` when present, else the
 * legacy metadata keys. Undefined when neither holds anything usable.
 */
export function readGitLink(node: LinkSource): GitLink | undefined {
	const link = node.git ?? readLegacyLink(node.metadata ?? {});
	const entries = Object.entries(link).filter(([, v]) => v !== undefined);
	return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * Metadata PATCH (null deletes the key) that removes the legacy link keys
 * present on the node. For writers that store the link in `node.git`.
 */
export function legacyGitMetadataPatch(node: LinkSource): Record<string, null> {
	const present = LEGACY_KEYS.filter((key) => key in (node.metadata ?? {}));
	return Object.fromEntries(present.map((key) => [key, null]));
}
