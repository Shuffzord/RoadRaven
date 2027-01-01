// The by-address form (`?url=`): which addresses are read, and what the page
// says when one cannot be.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	fetchRoadmap,
	readableAddress,
} from "../../../src/mainview/view/roadmapAddress";

const DOC = {
	version: "1.0",
	title: "T",
	nodes: [{ id: "a", title: "A", status: "blocked" }],
};
const ADDRESS = "https://example.com/roadmap.json";
const answer = (body: BodyInit, url = ADDRESS, status = 200) => {
	const response = new Response(body, { status });
	Object.defineProperty(response, "url", { value: url });
	const fetched = vi.fn(async (..._: unknown[]) => response);
	vi.stubGlobal("fetch", fetched);
	return fetched;
};

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("readableAddress", () => {
	it("turns a GitHub file page into its raw address", () => {
		for (const kind of ["blob", "raw"])
			expect(
				readableAddress(`https://github.com/o/r/${kind}/main/a/b.json`),
			).toBe("https://raw.githubusercontent.com/o/r/main/a/b.json");
	});

	it.each([
		"javascript:alert(1)",
		"file:///etc/passwd",
		"data:application/json,{}",
		"http://example.com/a.json",
		"//example.com/a.json",
		"roadmap.json",
		"https://user:secret@example.com/a.json",
		"",
	])("refuses %s", (raw) => {
		expect(() => readableAddress(raw)).toThrow(/https/);
	});
});

describe("fetchRoadmap", () => {
	it("reads the roadmap without cookies or a referrer", async () => {
		const fetched = answer(JSON.stringify(DOC));
		const read = await fetchRoadmap(ADDRESS);
		expect(read.roadmap.title).toBe("T");
		expect(fetched).toHaveBeenCalledTimes(1);
		expect(fetched.mock.calls[0]).toEqual([
			ADDRESS,
			expect.objectContaining({
				credentials: "omit",
				referrerPolicy: "no-referrer",
			}),
		]);
	});

	it("names the host that answered, not the one that passed it on", async () => {
		answer(JSON.stringify(DOC), "https://other.example/r.json");
		expect((await fetchRoadmap(ADDRESS)).host).toBe("other.example");
	});

	it("says which host refused", async () => {
		vi.stubGlobal("fetch", async () => {
			throw new TypeError("Failed to fetch");
		});
		await expect(fetchRoadmap(ADDRESS)).rejects.toThrow(/example\.com/);
	});

	it("gives the status of a missing file", async () => {
		answer("no", ADDRESS, 404);
		await expect(fetchRoadmap(ADDRESS)).rejects.toThrow(/404/);
	});

	it("refuses an answer that came from a plain http address", async () => {
		answer(JSON.stringify(DOC), "http://example.com/roadmap.json");
		await expect(fetchRoadmap(ADDRESS)).rejects.toThrow(/https/);
	});

	it("refuses a page, a wrong roadmap and a huge file", async () => {
		answer("<!doctype html>");
		await expect(fetchRoadmap(ADDRESS)).rejects.toThrow(/no valid roadmap/);
		answer('{"nodes":1}');
		await expect(fetchRoadmap(ADDRESS)).rejects.toThrow(/no valid roadmap/);
		answer(" ".repeat(2_000_001));
		await expect(fetchRoadmap(ADDRESS)).rejects.toThrow(/2 MB/);
	});
});
