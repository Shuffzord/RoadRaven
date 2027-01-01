// The sample links in the README and the docs: each names a file that this
// repository has, by an address the viewer reads, and it would be shown.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readRoadmap } from "../../../src/mainview/share/sharedRoadmap";
import { VIEW_URL } from "../../../src/mainview/share/shareLink";
import { readableAddress } from "../../../src/mainview/view/roadmapAddress";

const ROOT = join(__dirname, "../../../../..");
const MASTER = "https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/";

const pages = [
	"README.md",
	...readdirSync(join(ROOT, "docs"))
		.filter((name) => name.endsWith(".md"))
		.map((name) => `docs/${name}`),
];
const links = pages.flatMap((page) =>
	readFileSync(join(ROOT, page), "utf8")
		.split(/[\s()]/)
		.filter((word) => word.startsWith(`${VIEW_URL}?url=`))
		.map((link) => [page, link]),
);

it("are there", () => {
	expect(links.map(([page]) => page)).toContain("README.md");
});

it.each(links)("%s: %s opens", (_page, link) => {
	const address = readableAddress(new URL(link).searchParams.get("url") ?? "");
	expect(address.startsWith(MASTER)).toBe(true);
	const file = join(ROOT, address.slice(MASTER.length));
	const { roadmap } = readRoadmap(JSON.parse(readFileSync(file, "utf8")));
	expect(roadmap.nodes.length).toBeGreaterThan(0);
});
