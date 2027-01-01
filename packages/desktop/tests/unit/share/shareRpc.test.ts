// The brotli of share links, as the main process makes it: every text a link
// may hold comes back through the viewer's own decoder, and says its size.
import { decompress } from "brotli/decompress";
import { expect, it } from "vitest";
import { unpackedSize } from "../../../src/mainview/share/shareLink";
import { pack } from "../../helpers/shareLink";

let seed = 11;
const random = (below: number) => {
	seed = (seed * 48271) % 2147483647;
	return seed % below;
};
const KINDS: Record<string, () => string> = {
	words: () => ["the ", "test ", "plan ", "a", "\\n- [ ] "][random(5)],
	ascii: () => String.fromCharCode(32 + random(94)),
	Chinese: () => String.fromCharCode(0x4e00 + random(20_000)),
	emoji: () => String.fromCodePoint(0x1f300 + random(600)),
};
const text = (kind: string, length: number) =>
	Array.from({ length }, KINDS[kind]).join("").padEnd(200);

it.each(
	Object.keys(KINDS).flatMap((kind) =>
		[0, 1, 50, 300, 5000, 40_000].map((length) => [kind, length] as const),
	),
)("%s, %i of them", async (kind, length) => {
	const before = text(kind, length);
	const packed = Buffer.from(await pack(before), "base64");
	expect(unpackedSize(packed)).toBe(Buffer.byteLength(before));
	expect(Buffer.from(decompress(packed)).toString()).toBe(before);
});
