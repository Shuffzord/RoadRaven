// A share link carries the whole roadmap behind the `#`, which a browser never
// sends to a server: #v1.<the envelope as JSON, deflated, in base64url>.
import { checkOf } from "../../../../../packages/core/src/check";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import {
	type RoadmapNode,
	type RoadmapSchema,
	RoadmapSchemaSchema,
} from "../../../../../packages/core/src/schema";
import type { CheckState } from "../../../../../shared/checks";
import {
	LEFT_OUT,
	type LeftOut,
	parseJson,
	readCapped,
	readEnvelope,
	type SharedProof,
	type SharedRoadmap,
	ShareProblem,
} from "./sharedRoadmap";

/** The viewer page (src/mainview/view), which GitHub Pages serves. */
export const VIEW_URL = "https://shuffzord.github.io/RoadRaven/view/";
/** No link above this many characters. */
export const MAX_LINK = 16_000;
/** Above this, some chat apps do not take the link in a message. */
export const CHAT_LINK = 2_000;

const PREFIX = "#v1.";

/** What the sender ticked; the tree, statuses and pull requests always go. */
export type ShareChoice = Record<LeftOut, boolean>;

const KEYS: Record<LeftOut, readonly (keyof RoadmapNode)[]> = {
	notes: ["notes"],
	checks: ["check"],
	data: ["metadata", "plugin", "subscribe", "createdAt", "updatedAt"],
};

const isEmpty = (value: unknown) =>
	value === undefined ||
	value === "" ||
	(typeof value === "object" && Object.keys(value ?? {}).length === 0);

/** The branch and pull request, without what tools noted beside them. */
function plainLink(node: RoadmapNode): RoadmapNode["git"] {
	const { repo, branch, pr } = readGitLink(node) ?? {};
	return repo || branch || pr ? { repo, branch, pr } : undefined;
}

/**
 * A part that is loaded is in the tree. One that is not is only counted: its
 * path is nobody else's business.
 */
const sentRef = (node: RoadmapNode) =>
	node.$ref === undefined || node.children?.length ? undefined : "";

/** The node to send; what it leaves out that was there goes into `left`. */
function trimNode(
	node: RoadmapNode,
	choice: ShareChoice,
	left: Set<LeftOut>,
): RoadmapNode {
	const sent: RoadmapNode = { ...node, check: checkOf(node) };
	if (!choice.data) sent.git = plainLink(node);
	for (const part of LEFT_OUT) {
		if (choice[part]) continue;
		for (const key of KEYS[part]) {
			if (!isEmpty(sent[key])) left.add(part);
			delete sent[key];
		}
	}
	sent.$ref = sentRef(node);
	sent.children = node.children?.map((c) => trimNode(c, choice, left));
	return sent;
}

/** The bytes through a (de)compressor; the reader sees what goes wrong. */
function through(
	bytes: Uint8Array<ArrayBuffer>,
	step: CompressionStream | DecompressionStream,
): ReadableStream<Uint8Array<ArrayBuffer>> {
	const writer = step.writable.getWriter();
	const ignore = () => undefined;
	writer.write(bytes).catch(ignore);
	writer.close().catch(ignore);
	return step.readable;
}

const RECORDED = /^(passed|failed|stale|accepted)$/;

/** Results only: a reason or a command's output can hold anything. */
function recordedProof(states: Record<string, CheckState>): SharedProof {
	const results = Object.entries(states)
		.filter(([, s]) => RECORDED.test(s.state))
		.map(([id, { state, commit, at }]) => [id, { state, commit, at }]);
	return Object.fromEntries(results);
}

/**
 * The `#…` part of a link. `doc` has been through the schema, which drops the
 * keys it does not know: a linked file can bring any.
 */
export async function packFragment(
	doc: RoadmapSchema,
	states: Record<string, CheckState>,
	choice: ShareChoice,
): Promise<string> {
	const left = new Set<LeftOut>();
	const nodes = doc.nodes.map((node) => trimNode(node, choice, left));
	const { revision: _, themeConfig, ...rest } = doc;
	if (!choice.data && !isEmpty(themeConfig)) left.add("data");
	const roadmap = { ...rest, ...(choice.data && { themeConfig }), nodes };
	const proof = choice.checks ? recordedProof(states) : undefined;
	const envelope = {
		roadmap,
		proof,
		left: LEFT_OUT.filter((part) => left.has(part)),
	};
	const packed = through(
		new TextEncoder().encode(JSON.stringify(envelope)),
		new CompressionStream("deflate-raw"),
	);
	const bytes = new Uint8Array(await new Response(packed).arrayBuffer());
	const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
	return (
		PREFIX +
		btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
	);
}

const damaged = () =>
	new ShareProblem(
		"This link is cut off or damaged. Some apps shorten long links: ask for it again, or copy all of it.",
	);

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
	if (!/^[\w-]+$/.test(base64url)) throw damaged();
	try {
		const binary = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
		return Uint8Array.from(binary, (c) => c.charCodeAt(0));
	} catch {
		throw damaged();
	}
}

/** The roadmap in the `#…` part of a link, or a ShareProblem. */
export async function readFragment(
	hash: string,
	limit = MAX_LINK,
): Promise<SharedRoadmap> {
	if (/^#v\d+\./.test(hash) && !hash.startsWith(PREFIX))
		throw new ShareProblem(
			"This link was made by a newer RoadRaven than this page knows.",
		);
	if (!hash.startsWith(PREFIX))
		throw new ShareProblem("This is not a roadmap link.");
	if (hash.length > limit)
		throw new ShareProblem("This link is too long to be a roadmap link.");
	const unpacked = through(
		bytesOf(hash.slice(PREFIX.length)),
		new DecompressionStream("deflate-raw"),
	);
	const text = await readCapped(unpacked).catch((error: unknown) => {
		throw error instanceof ShareProblem ? error : damaged();
	});
	return readEnvelope(parseJson(text, damaged()));
}

export interface MadeLink {
	/** Null when there can be none. */
	link: string | null;
	length: number;
	/** Why the viewer would not show this roadmap, by address either. */
	problem?: string;
}

/** The link for a roadmap, opened once here so that nobody gets a broken one. */
export async function makeShareLink(
	doc: RoadmapSchema,
	states: Record<string, CheckState>,
	choice: ShareChoice,
): Promise<MadeLink> {
	const { data } = RoadmapSchemaSchema.safeParse(doc);
	const hash = await packFragment(data ?? doc, states, choice);
	const link = VIEW_URL + hash;
	const { length } = link;
	try {
		await readFragment(hash, Number.POSITIVE_INFINITY);
	} catch (error) {
		if (!(error instanceof ShareProblem)) throw error;
		return { link: null, length, problem: error.message };
	}
	return { link: length <= MAX_LINK ? link : null, length };
}
