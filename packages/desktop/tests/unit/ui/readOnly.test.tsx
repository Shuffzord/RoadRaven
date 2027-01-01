/** @vitest-environment jsdom */
// The viewer page shows a stranger's roadmap read-only (uiStore.readOnly): no
// key, menu or click in the shared canvas and side panel changes it.
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { RoadRavenContextMenu } from "../../../src/mainview/components/ContextMenu";
import { MarkdownRenderer } from "../../../src/mainview/components/MarkdownRenderer";
import { NodeProofBadge } from "../../../src/mainview/components/NodeProofBadge";
import { SidePanel } from "../../../src/mainview/components/SidePanel";
import { useInlineRename } from "../../../src/mainview/hooks/useInlineRename";
import { useKeyboardRouter } from "../../../src/mainview/hooks/useKeyboardRouter";
import { useFileViewStore } from "../../../src/mainview/store/fileViewStore";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { useUiStore } from "../../../src/mainview/store/uiStore";
import { resetStore } from "../../helpers/resetStore";

const COMMIT = "4be1c0d4be1c0d4be1c0d4be1c0d4be1c0d4be1c";
const SCHEMA: RoadmapSchema = {
	version: "1.0",
	title: "T",
	nodes: [
		{
			id: "root",
			title: "Root",
			status: "completed",
			notes: "Some notes",
			check: { run: ["bun", "test"] },
			children: [
				{ id: "a", title: "A", status: "blocked" },
				{ id: "b", title: "B", status: "blocked" },
			],
		},
	],
};
const togglePanelFocus = vi.fn();

beforeEach(() => {
	resetStore();
	useUiStore.setState({ readOnly: true });
	useRoadmapStore.getState().loadSchema(structuredClone(SCHEMA), null);
	useRoadmapStore.getState().setFocusedNode("a");
});

afterEach(() => {
	useUiStore.setState({ readOnly: false });
	useProofStore.setState({ states: {}, bareDone: {} });
	resetStore();
});

function press(key: string, mods: KeyboardEventInit = {}): boolean {
	return !fireEvent.keyDown(document, { key, ...mods });
}

describe("keyboard", () => {
	const ctrl = { ctrlKey: true };
	const alt = { altKey: true };
	it("leaves the roadmap as it is, whatever is pressed", () => {
		renderHook(() => {
			const inlineRename = useInlineRename();
			useKeyboardRouter({ inlineRename, togglePanelFocus });
		});
		const before = JSON.stringify(useRoadmapStore.getState().schema);
		for (const key of ["Enter", "Tab", "Delete", "Backspace", "F2", "1", "2"])
			expect(press(key), key).toBe(false);
		for (const key of ["d", "v", "z", "y", "n", "o", "s", "ArrowRight"])
			press(key, ctrl);
		press("Enter", { shiftKey: true });
		for (const key of ["ArrowDown", "ArrowUp"]) press(key, alt);
		const state = useRoadmapStore.getState();
		expect(JSON.stringify(state.schema)).toBe(before);
		expect(state.pendingConfirmation).toBeNull();
	});

	it("leaves Space to a button and the arrows to the side panel", () => {
		renderHook(() => {
			const inlineRename = useInlineRename();
			useKeyboardRouter({ inlineRename, togglePanelFocus });
		});
		render(
			<>
				<button type="button">About</button>
				<aside tabIndex={-1}>notes</aside>
			</>,
		);
		const about = screen.getByRole("button");
		about.focus();
		expect(fireEvent.keyDown(about, { key: " " })).toBe(true);
		const panel = screen.getByText("notes");
		panel.focus();
		expect(fireEvent.keyDown(panel, { key: "ArrowDown" })).toBe(true);
		expect(fireEvent.keyDown(panel, { key: "F6" })).toBe(false);
	});

	it("still walks the tree, folds and opens a card", () => {
		renderHook(() => {
			const inlineRename = useInlineRename();
			useKeyboardRouter({ inlineRename, togglePanelFocus });
		});
		useRoadmapStore.getState().setFocusedNode("root");
		expect(press("c")).toBe(true);
		expect(useFileViewStore.getState().collapsedIds.has("root")).toBe(true);
		press("c");
		expect(press("ArrowDown")).toBe(true);
		expect(press(" ")).toBe(true);
		expect(press("F6")).toBe(true);
		expect(togglePanelFocus).toHaveBeenCalled();
	});
});

it("does not open the rename input", () => {
	const { result } = renderHook(() => useInlineRename());
	result.current.open("a");
	expect(result.current.state.nodeId).toBeNull();
});

it("offers only the view commands in the context menu", async () => {
	render(
		<RoadRavenContextMenu>
			<div data-source-id="a">card</div>
		</RoadRavenContextMenu>,
	);
	fireEvent.contextMenu(screen.getByText("card"));
	const items = (await screen.findAllByRole("menuitem")).map(
		(i) => i.textContent,
	);
	expect(items).toContain("Fit to View");
	expect(items.join()).not.toMatch(/Rename|Add|Paste|Delete|Undo|Status|Move/);
});

describe("side panel", () => {
	const open = (id: string) => {
		useRoadmapStore.getState().setSelectedNode(id);
		render(<SidePanel isOpen onClose={vi.fn()} />);
	};

	it("shows the card and has no way into editing", () => {
		open("root");
		expect(screen.getByText("Some notes")).toBeTruthy();
		expect(screen.getByText("Card details")).toBeTruthy();
		expect(screen.queryByText("root")).toBeNull();
		expect(screen.queryByRole("button", { name: "Edit node" })).toBeNull();
		fireEvent.click(screen.getByRole("heading", { name: "Root" }));
		fireEvent.keyDown(window, { key: "e" });
		expect(screen.queryByRole("textbox")).toBeNull();
	});

	it("says nothing about what the link may have left out", () => {
		open("a");
		expect(screen.queryByText(/^No (check|metadata|notes)/)).toBeNull();
		expect(screen.queryByText(/No events received/)).toBeNull();
	});

	it("opens the pull request in a new tab, without an app to ask", () => {
		const opened = vi.fn();
		vi.stubGlobal("open", opened);
		useRoadmapStore.getState().updateNodeGit("a", { repo: "o/r", pr: 3 });
		open("a");
		fireEvent.click(screen.getByRole("button", { name: /pull request/i }));
		vi.unstubAllGlobals();
		expect(opened).toHaveBeenCalledWith(
			"https://github.com/o/r/pull/3",
			"_blank",
			"noopener,noreferrer",
		);
	});

	it("shows a check's result as recorded and cannot run it", () => {
		useProofStore.setState({
			states: {
				root: {
					nodeId: "root",
					state: "failed",
					commit: COMMIT,
					at: "2026-02-03T04:05:06.000Z",
				},
			},
		});
		open("root");
		expect(screen.getByRole("status").textContent).toBe(
			"Failed at commit 4be1c0d, as recorded by the sender",
		);
		expect(screen.queryByRole("button", { name: /Run check/ })).toBeNull();
	});

	it("says that a check without a recorded result did not run here", () => {
		useProofStore.setState({
			states: { root: { nodeId: "root", state: "not-run" } },
		});
		open("root");
		expect(screen.getByRole("status").textContent).toMatch(
			/^The sender has no result for this check/,
		);
	});
});

it("marks the line on the card as recorded", () => {
	useProofStore.setState({
		states: { root: { nodeId: "root", state: "passed", commit: COMMIT } },
	});
	const { container } = render(<NodeProofBadge nodeId="root" />);
	expect(container.textContent).toBe(
		"✓ Passed at commit 4be1c0d, as recorded by the sender",
	);
});

describe("notes", () => {
	const html = (content: string) =>
		render(<MarkdownRenderer content={content} />).container;

	it("turns a picture into a link, so that nothing is fetched", () => {
		const el = html("![a chart](https://evil.example/x.png)");
		expect(el.querySelector("img")).toBeNull();
		const link = el.querySelector("a");
		expect(link?.getAttribute("href")).toBe("https://evil.example/x.png");
		expect(link?.textContent).toBe("Picture: a chart");
	});

	it("keeps a picture inside a link as that link's text", () => {
		const el = html("[![badge](https://e.example/b.svg)](https://e.example/)");
		expect(el.querySelectorAll("a")).toHaveLength(1);
		expect(el.textContent).toContain("Picture: badge");
	});

	it("opens links in a new tab that knows nothing of this one", () => {
		const link = html("[x](https://e.example/)").querySelector("a");
		expect(link?.getAttribute("target")).toBe("_blank");
		expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
	});

	it("drops links that lead nowhere from this page", () => {
		const el = html("See[^1] and [x](other.md) [m](mailto:a@b.c)\n\n[^1]: why");
		const links = [...el.querySelectorAll("a[href]")];
		expect(links.map((a) => a.getAttribute("href"))).toEqual(["mailto:a@b.c"]);
	});

	it.each([
		["long", "word *a* ".repeat(2000)],
		["deep quotes", `${">".repeat(1700)}a`],
		["deep quotes, spaced", `${"> ".repeat(1700)}a`],
		["deep emphasis", `${"**a *b ".repeat(600)}${"c* d** ".repeat(600)}`],
		["a wide table", `${"|a".repeat(1250)}|\n${"|-".repeat(1250)}|`],
	])("shows %s notes as plain text", (_name, content) => {
		const el = html(content);
		expect(el.querySelector("pre")?.textContent).toBe(content);
		expect(el.querySelector("blockquote, em, table")).toBeNull();
	});

	it("shows pictures in the app as before", () => {
		useUiStore.setState({ readOnly: false });
		const el = html("![a](https://e.example/x.png) [x](https://e.example/)");
		expect(el.querySelector("img")).not.toBeNull();
		expect(el.querySelector("a")?.hasAttribute("target")).toBe(false);
	});
});
