// The reading side of a share link (shareLink.ts says how one is made). Only
// the viewer page reads links, so the brotli decoder is in no other bundle.

import {
	parseJson,
	readParcel,
	type SharedRoadmap,
	ShareProblem,
} from "./sharedRoadmap";
import { checkBytes, MAX_LINK, PREFIX, unpackedSize } from "./shareLink";

const damaged = () =>
	new ShareProblem(
		"This link is cut off or damaged. Some apps shorten long links: ask for it again, or copy all of it.",
	);

function bytesOf(base64url: string): Uint8Array {
	if (!/^[\w-]+$/.test(base64url)) throw damaged();
	try {
		const binary = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
		return Uint8Array.from(binary, (c) => c.charCodeAt(0));
	} catch {
		throw damaged();
	}
}

/** The text in a link. Its size is checked before anything is unpacked. */
async function unpack(bytes: Uint8Array): Promise<string> {
	const packed = bytes.subarray(2);
	const size = unpackedSize(packed);
	if (size === null) throw damaged();
	const { decompress } = await import("brotli/decompress");
	let text: string;
	try {
		text = new TextDecoder().decode(decompress(packed, size));
	} catch {
		throw damaged();
	}
	const [high, low] = checkBytes(text);
	if (bytes[0] !== high || bytes[1] !== low) throw damaged();
	return text;
}

/** The roadmap in the `#…` part of a link, or a ShareProblem. */
export async function readFragment(hash: string): Promise<SharedRoadmap> {
	if (/^#v\d+\./.test(hash) && !hash.startsWith(PREFIX))
		throw new ShareProblem(
			"This link was made by a newer RoadRaven than this page knows.",
		);
	if (!hash.startsWith(PREFIX))
		throw new ShareProblem("This is not a roadmap link.");
	if (hash.length > MAX_LINK)
		throw new ShareProblem("This link is too long to be a roadmap link.");
	const text = await unpack(bytesOf(hash.slice(PREFIX.length)));
	return readParcel(parseJson(text, damaged()));
}
