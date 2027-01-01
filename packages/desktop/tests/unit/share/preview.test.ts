// What a chat reads to show a picture beside a share link. Whether a chat
// shows it is up to the chat; this holds what can be held here.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { VIEW_URL } from "../../../src/mainview/share/shareLink";

const VIEW = join(__dirname, "../../../src/mainview/view");
const html = readFileSync(join(VIEW, "index.html"), "utf8");
const meta = (name: string) =>
	html.match(
		new RegExp(`<meta (?:property|name)="${name}" content="([^"]+)"`),
	)?.[1];

it("names a large picture by its full address", () => {
	expect(meta("og:title")).toBeTruthy();
	expect(meta("og:description")).toBeTruthy();
	expect(meta("og:image:alt")).toBeTruthy();
	expect(meta("twitter:card")).toBe("summary_large_image");
	expect(meta("og:image")?.startsWith(VIEW_URL)).toBe(true);
});

it("has that picture, in the size it says, small enough for every chat", () => {
	const name = meta("og:image")?.slice(VIEW_URL.length) ?? "";
	const file = join(VIEW, "public", name);
	const png = readFileSync(file);
	expect(png.subarray(1, 4).toString()).toBe("PNG");
	expect(String(png.readUInt32BE(16))).toBe(meta("og:image:width"));
	expect(String(png.readUInt32BE(20))).toBe(meta("og:image:height"));
	expect(statSync(file).size).toBeLessThan(300_000);
});
