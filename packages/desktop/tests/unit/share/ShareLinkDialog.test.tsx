/** @vitest-environment jsdom */
// "Copy Share Link…": the warning, the tick boxes, the lengths and the copy.
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { ShareLinkDialog } from "../../../src/mainview/components/ShareLinkDialog";
import { getFileCommand } from "../../../src/mainview/lib/fileCommands";
import { readFragment, VIEW_URL } from "../../../src/mainview/share/shareLink";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { useShareStore } from "../../../src/mainview/store/shareStore";
import { resetStore } from "../../helpers/resetStore";

const writeText = vi.fn(async (_: string) => undefined);

/** Text that does not pack: about 1.3 characters of link for each character. */
function noise(length: number): string {
	let seed = 7;
	let text = "";
	while (text.length < length) {
		seed = (seed * 48271) % 2147483647;
		text += String.fromCharCode(33 + (seed % 90));
	}
	return text;
}

const docWith = (notes: string): RoadmapSchema => ({
	version: "1.0",
	title: "T",
	nodes: [
		{
			id: "a",
			title: "A",
			status: "completed",
			notes,
			check: { run: ["bun", "test"] },
			metadata: { agent: "x" },
		},
	],
});

async function open(doc: RoadmapSchema): Promise<void> {
	useRoadmapStore.getState().loadSchema(doc, null);
	await getFileCommand("copyShareLink").run();
	render(<ShareLinkDialog />);
}

const field = () =>
	screen.findByRole("textbox", {
		name: "Share link",
	}) as Promise<HTMLInputElement>;
const box = (name: RegExp) => screen.getByRole("checkbox", { name });
const inside = async () => readFragment(new URL((await field()).value).hash);

beforeEach(() => {
	resetStore();
	vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
});

afterEach(() => {
	useShareStore.setState({ open: false });
	useProofStore.setState({ states: {} });
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	resetStore();
});

describe("ShareLinkDialog", () => {
	it("says who can read it, and copies the link", async () => {
		await open(docWith("short"));
		expect(
			screen.getByText(
				/Anyone who has the link can read it, and you cannot take it back/,
			),
		).toBeTruthy();
		const { value } = await field();
		expect(value.startsWith(VIEW_URL)).toBe(true);
		fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
		await screen.findByRole("button", { name: "Copied" });
		expect(writeText).toHaveBeenCalledWith(value);
	});

	it("starts with notes and checks in, other tool data out", async () => {
		await open(docWith("short"));
		const read = await inside();
		expect(read.roadmap.nodes[0].notes).toBe("short");
		expect(read.roadmap.nodes[0].check).toBeDefined();
		expect(read.roadmap.nodes[0].metadata).toBeUndefined();
		expect(
			screen.getByText(/the commands and file names they run/),
		).toBeTruthy();
	});

	it("makes a new link when a box changes", async () => {
		await open(docWith("short"));
		const first = (await field()).value;
		fireEvent.click(box(/Include notes/));
		await waitFor(async () => expect((await field()).value).not.toBe(first));
		expect((await inside()).roadmap.nodes[0].notes).toBeUndefined();
	});

	it("names Discord above 2,000 characters and what leaving notes out gives", async () => {
		await open(docWith(noise(3000)));
		expect(await screen.findByText(/too long for.*Discord/)).toBeTruthy();
		expect(screen.getByText(/Without notes it would be \d+ /)).toBeTruthy();
	});

	it("gives no link above 16,000 characters, and the other way", async () => {
		await open(docWith(noise(20_000)));
		expect(await screen.findByText(/too big for a link/)).toBeTruthy();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.getByText(/\?url=/)).toBeTruthy();
		const copy = screen.getByRole("button", { name: "Copy link" });
		expect(copy).toHaveProperty("disabled", true);
	});

	it("gives the real reason, and no advice that would fail too", async () => {
		await open({ version: "1.0", title: "T", nodes: [] });
		expect(await screen.findByText(/no cards/)).toBeTruthy();
		expect(screen.queryByText(/too big|url=/)).toBeNull();
	});

	it("does not call a link copied that has changed since", async () => {
		await open(docWith("short"));
		await field();
		let finish = () => undefined as void;
		writeText.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = () => resolve(undefined);
			}),
		);
		fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
		fireEvent.click(box(/Include notes/));
		finish();
		await field();
		expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
	});

	it("follows the roadmap while it is open", async () => {
		await open(docWith("short"));
		await field();
		act(() => useRoadmapStore.getState().renameNode("a", "Renamed"));
		await waitFor(async () =>
			expect((await inside()).roadmap.nodes[0].title).toBe("Renamed"),
		);
	});

	it("says so when no link can be made", async () => {
		vi.stubGlobal("CompressionStream", undefined);
		await open(docWith("short"));
		expect(await screen.findByText(/could not be made here/)).toBeTruthy();
	});

	it("tells how to copy by hand when the clipboard refuses", async () => {
		vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
		await open(docWith("short"));
		await field();
		fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
		expect(
			await screen.findByText(/select the link and copy it/i),
		).toBeTruthy();
	});
});
