/** @vitest-environment jsdom */
// "Copy Share Link…": the warning, the tick boxes, the lengths and the copy.
import {
	act,
	configure,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { ShareLinkDialog } from "../../../src/mainview/components/ShareLinkDialog";
import { getFileCommand } from "../../../src/mainview/lib/fileCommands";
import { readFragment } from "../../../src/mainview/share/openLink";
import { VIEW_URL } from "../../../src/mainview/share/shareLink";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { useShareStore } from "../../../src/mainview/store/shareStore";
import { resetStore } from "../../helpers/resetStore";
import { makeLink, pack } from "../../helpers/shareLink";

// Several links are packed for each choice, which a busy machine takes time for.
configure({ asyncUtilTimeout: 4000 });

const rpc = vi.hoisted(() => ({ request: {} as Record<string, unknown> }));
vi.mock("../../../src/mainview/rpc", () => ({ electroview: { rpc } }));

const writeText = vi.fn(async (_: string) => undefined);

/** Text that does not pack: about 1.3 characters of link for each character. */
function noise(length: number, seed = 7): string {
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
	// A roadmap that cannot be shared says so at once.
	await act(async () => undefined);
}

const BOTH = { notes: true, checks: true, links: true, data: false };
const field = () =>
	screen.findByRole("textbox", {
		name: "Share link",
	}) as Promise<HTMLInputElement>;
const box = (name: RegExp) => screen.getByRole("checkbox", { name });
const inside = async () => {
	const { value } = await field();
	// The dialog goes on packing meanwhile.
	return act(() => readFragment(new URL(value).hash));
};

const PACKS = {
	packText: async ({ text }: { text: string }) => ({
		packed: await pack(text),
	}),
};

beforeEach(() => {
	resetStore();
	rpc.request = { ...PACKS };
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
			screen.getByText(/the commands, file names, branch names and commits/),
		).toBeTruthy();
	});

	it("makes a new link when a box changes", async () => {
		await open(docWith("short"));
		const first = (await field()).value;
		fireEvent.click(box(/Include notes/));
		await waitFor(async () => expect((await field()).value).not.toBe(first));
		expect((await inside()).roadmap.nodes[0].notes).toBeUndefined();
	});

	it("shows the length against the limit, and what each box adds", async () => {
		await open(docWith("short"));
		const { value } = await field();
		expect(
			screen.getByText(`1 card. ${value.length} of 16,000 characters.`),
		).toBeTruthy();
		const { length } = await act(() =>
			makeLink(docWith(""), {}, { ...BOTH, notes: false }),
		);
		const notes = value.length - length;
		expect((await screen.findAllByText(/^1 card · adds/))[0].textContent).toBe(
			`1 card · adds ${notes}`,
		);
		expect(await screen.findByText(/^1 card · would add \d+$/)).toBeTruthy();
	});

	it("says when there is nothing behind a box", async () => {
		const doc = docWith("");
		delete doc.nodes[0].check;
		await open(doc);
		await field();
		expect(screen.getAllByText("none in this roadmap")).toHaveLength(3);
	});

	it("names Discord above 2,000 characters, and leaves notes out on a click", async () => {
		await open(docWith(noise(3000)));
		expect(await screen.findByText(/too long for.*Discord/i)).toBeTruthy();
		fireEvent.click(
			await screen.findByRole("button", {
				name: /^Leave out notes: [\d,]+ characters$/,
			}),
		);
		expect(box(/Include notes/)).toHaveProperty("checked", false);
		expect((await inside()).roadmap.nodes[0].notes).toBeUndefined();
	});

	it("says how far over the limit it is, and what makes it fit", async () => {
		await open(docWith(noise(20_000)));
		expect(
			await screen.findByText(/^[\d,]+ characters over the limit/),
		).toBeTruthy();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.getByText(/\?url=/)).toBeTruthy();
		expect(screen.getByRole("button", { name: "Copy link" })).toHaveProperty(
			"disabled",
			true,
		);
		fireEvent.click(
			await screen.findByRole("button", { name: /^Leave out notes/ }),
		);
		expect((await field()).value.length).toBeLessThan(2000);
	});

	it("offers to leave everything out when no one box is enough", async () => {
		const doc = docWith(noise(20_000));
		doc.nodes[0].check = { run: ["x".repeat(900)] };
		doc.nodes[0].children = Array.from({ length: 30 }, (_, i) => ({
			id: `c${i}`,
			title: "C",
			status: "blocked",
			check: { run: [noise(990, i + 100)] },
		}));
		await open(doc);
		fireEvent.click(
			await screen.findByRole("button", {
				name: /^Leave out notes and checks/,
			}),
		);
		expect((await field()).value.length).toBeLessThan(2000);
	});

	describe("one branch", () => {
		const tree = (): RoadmapSchema => {
			const doc = docWith(noise(20_000));
			const children = [{ id: "b", title: "Part", status: "blocked" }];
			return { ...doc, nodes: [{ ...doc.nodes[0], children }] };
		};
		const openAt = async (selected: string | null) => {
			useRoadmapStore.getState().loadSchema(tree(), null);
			useRoadmapStore.getState().setSelectedNode(selected);
			useShareStore.setState({ open: true });
			render(<ShareLinkDialog />);
			await act(async () => undefined);
		};

		it("is offered for the selected card, with the whole one preset", async () => {
			await openAt("b");
			expect(
				screen.getByRole("radio", { name: "Whole roadmap" }),
			).toHaveProperty("checked", true);
			fireEvent.click(screen.getByRole("radio", { name: "Only: Part" }));
			expect((await inside()).roadmap.nodes[0].id).toBe("b");
			expect(
				screen.getByText(/contains “Part” and everything under it/),
			).toBeTruthy();
			expect(screen.getByText(/^1 card\./)).toBeTruthy();
		});

		it("is not asked about without a selected card, or for the only root", async () => {
			await openAt("a");
			expect(screen.queryByRole("radio")).toBeNull();
		});

		it("is never swapped for the whole roadmap when the card goes", async () => {
			await openAt("b");
			fireEvent.click(screen.getByRole("radio", { name: "Only: Part" }));
			await field();
			// An agent selects another card: the choice stays.
			act(() => useRoadmapStore.getState().setSelectedNode("a"));
			expect((await inside()).roadmap.nodes[0].id).toBe("b");
			act(() => void useRoadmapStore.getState().deleteNode("b"));
			expect(await screen.findByText(/no longer in it/)).toBeTruthy();
			expect(screen.queryByRole("textbox", { name: "Share link" })).toBeNull();
			expect(screen.getByRole("button", { name: "Copy link" })).toHaveProperty(
				"disabled",
				true,
			);
		});

		it("is not offered for an id that two cards have", async () => {
			const doc = tree();
			doc.nodes.push({ id: "b", title: "Private", status: "blocked" });
			useRoadmapStore.getState().loadSchema(doc, null);
			useRoadmapStore.getState().setSelectedNode("b");
			useShareStore.setState({ open: true });
			render(<ShareLinkDialog />);
			await act(async () => undefined);
			expect(screen.queryByRole("radio")).toBeNull();
		});

		it("is one click when the whole roadmap is too big", async () => {
			await openAt("b");
			fireEvent.click(
				await screen.findByRole("button", {
					name: /^Share only “Part”: [\d,]+ characters$/,
				}),
			);
			expect((await inside()).part).toBe(true);
		});
	});

	it("saves a file to send when there can be no link", async () => {
		const saveCopy = vi.fn(async (_: unknown) => ({ path: "/x/roadmap.json" }));
		rpc.request = { ...PACKS, saveCopy };
		await open(docWith(noise(20_000)));
		fireEvent.click(
			await screen.findByRole("button", { name: "Save a file to send" }),
		);
		expect(await screen.findByText(/Saved\. Send it with/)).toBeTruthy();
		const { json } = saveCopy.mock.calls[0][0] as { json: string };
		expect(JSON.parse(json).nodes[0].metadata).toBeUndefined();
		expect(JSON.parse(json).nodes[0].notes).toHaveLength(20_000);
	});

	it("says what always goes in, and lets links to pull requests stay out", async () => {
		const doc = docWith("short");
		doc.nodes[0].git = { repo: "acme/secret", branch: "feat/x", pr: 7 };
		await open(doc);
		expect(screen.getByText(/^Always in the link:/)).toBeTruthy();
		expect((await inside()).roadmap.nodes[0].git?.repo).toBe("acme/secret");
		fireEvent.click(box(/branch and pull request links/));
		const read = await inside();
		expect(JSON.stringify(read.roadmap)).not.toMatch(/acme|feat|"pr"/);
		expect(read.left).toEqual(["data", "links"]);
	});

	it("previews the link where the reader would open it", async () => {
		const openExternal = vi.fn(async (_: unknown) => ({ ok: true }));
		rpc.request = { ...PACKS, openExternal };
		await open(docWith("short"));
		const { value } = await field();
		fireEvent.click(screen.getByRole("button", { name: "Preview" }));
		await waitFor(() =>
			expect(openExternal).toHaveBeenCalledWith({ url: value }),
		);
	});

	it("says so when the system does not open the preview", async () => {
		rpc.request = { ...PACKS, openExternal: async () => ({ ok: false }) };
		await open(docWith("short"));
		await field();
		fireEvent.click(screen.getByRole("button", { name: "Preview" }));
		expect(await screen.findByText(/could not be opened/)).toBeTruthy();
	});

	it("says that a reader sees only the first of several trees", async () => {
		const doc = docWith("short");
		await open({ ...doc, nodes: [...doc.nodes, { ...doc.nodes[0], id: "b" }] });
		expect(
			screen.getByText(/2 separate trees\. The reader sees only the first/),
		).toBeTruthy();
	});

	it("gives the real reason, and no advice that would fail too", async () => {
		await open({ version: "1.0", title: "T", nodes: [] });
		expect(await screen.findByText(/no cards/)).toBeTruthy();
		expect(screen.queryByText(/too big|url=/)).toBeNull();
	});

	it("closes when another roadmap is opened", async () => {
		await open(docWith("short"));
		expect(screen.getByText(/the whole roadmap “T”/)).toBeTruthy();
		const other = { ...docWith("other"), title: "Client" };
		act(() => useRoadmapStore.getState().loadSchema(other, "/client.json"));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("offers what makes it fit above 2 MB, where not even a file opens", async () => {
		await open(docWith("x".repeat(2_100_000)));
		expect(await screen.findByText(/larger than 2 MB/)).toBeTruthy();
		expect(screen.queryByRole("button", { name: /Save a file/ })).toBeNull();
		fireEvent.click(
			await screen.findByRole("button", { name: /^Leave out notes/ }),
		);
		expect((await inside()).roadmap.nodes[0].notes).toBeUndefined();
	});

	it("drops a link that was being packed when a result changed", async () => {
		const result = (state: "passed" | "failed") =>
			useProofStore.setState({
				states: { a: { nodeId: "a", state, commit: "4be1c0d4be1c0d" } },
			});
		let packs = 0;
		rpc.request = {
			packText: async ({ text }: { text: string }) => {
				const packed = await pack(text);
				// The result changes as the first link is on its way back.
				if (++packs === 1) result("failed");
				return { packed };
			},
		};
		result("passed");
		await open(docWith("short"));
		await waitFor(async () =>
			expect((await inside()).proof.a.state).toBe("failed"),
		);
	});

	it("says so when the app does not answer", async () => {
		rpc.request = { packText: async () => Promise.reject(new Error("gone")) };
		await open(docWith("short"));
		expect(await screen.findByText(/could not be packed here/)).toBeTruthy();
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

	it("never offers a result that the app has taken back", async () => {
		const result = (state: "passed" | "failed") =>
			useProofStore.setState({
				states: { a: { nodeId: "a", state, commit: "4be1c0d4be1c0d" } },
			});
		result("passed");
		await open(docWith("short"));
		expect((await inside()).proof.a.state).toBe("passed");
		act(() => result("failed"));
		await waitFor(async () =>
			expect((await inside()).proof.a.state).toBe("failed"),
		);
	});

	it("keeps the link when the app only looks again", async () => {
		const look = () =>
			useProofStore.setState({
				states: { a: { nodeId: "a", state: "passed", reason: "same" } },
			});
		look();
		await open(docWith("short"));
		const before = await field();
		act(look);
		expect(screen.getByRole("textbox", { name: "Share link" })).toBe(before);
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
