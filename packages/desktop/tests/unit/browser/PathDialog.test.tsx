/** @vitest-environment jsdom */
// Browser mode: the tab's open / save dialog, driven by the keyboard.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DirEntry } from "../../../../../shared/browserProtocol";
import {
	type ListDir,
	PathDialog,
} from "../../../src/mainview/browser/PathDialog";
import {
	type PickParams,
	pickPath,
	usePathDialogStore,
} from "../../../src/mainview/browser/pathDialogStore";

const dir = (path: string): DirEntry => ({
	name: path.split("/").pop() ?? path,
	path,
	kind: "dir",
});
const file = (path: string): DirEntry => ({ ...dir(path), kind: "file" });

// The host's file system as the dialog sees it.
const TREE: Record<string, DirEntry[]> = {
	"/work": [
		file("/work/zeta.json"),
		file("/work/notes.txt"),
		dir("/work/sub"),
		file("/work/alpha.JSON"),
	],
	"/work/sub": [file("/work/sub/deep.json")],
	"/work/empty": [],
	"/": [dir("/work")],
};

const listDir = vi.fn<ListDir>(async (path) => {
	const at = path ?? "/work";
	const entries = TREE[at];
	const parent = at === "/" ? null : at.slice(0, at.lastIndexOf("/")) || "/";
	if (!entries) {
		return { path: at, parent, entries: [], error: `Cannot read ${at}` };
	}
	return { path: at, parent, entries };
});

const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

async function openDialog(params: Partial<PickParams> = {}) {
	render(<PathDialog listDir={listDir} />);
	let answer: Promise<{ path: string | null }> | undefined;
	act(() => {
		answer = pickPath({ mode: "open", title: "Open roadmap", ...params });
	});
	await settle();
	// Wrapped: an async function that returns the promise would wait for it.
	return { answer: answer as Promise<{ path: string | null }> };
}

const rows = () => screen.getAllByRole("option").map((el) => el.textContent);
const focused = () => document.activeElement?.textContent;
const key = (k: string) =>
	act(() => {
		fireEvent.keyDown(document.activeElement as Element, { key: k });
	});
const folderField = () => screen.getByLabelText("Folder") as HTMLInputElement;

afterEach(() => {
	cleanup();
	usePathDialogStore.setState({
		picks: [],
		places: { homeDir: "", workspaceDir: null, pathSeparator: "/" },
	});
	listDir.mockClear();
});

describe("PathDialog: open", () => {
	it("is closed until a path is asked for", () => {
		render(<PathDialog listDir={listDir} />);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("lists folders first, then the files of the asked-for kind, and starts in the list", async () => {
		await openDialog();
		expect(screen.getByRole("dialog").textContent).toContain("Open roadmap");
		expect(listDir).toHaveBeenCalledWith(null);
		expect(rows()).toEqual(["sub", "alpha.JSON", "zeta.json"]);
		expect(folderField().value).toBe("/work");
		expect(focused()).toBe("sub");
		expect(
			(screen.getByRole("button", { name: "Open" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	it("moves with the arrow keys, Home and End, and the row under focus is the choice", async () => {
		await openDialog();
		key("ArrowDown");
		expect(focused()).toBe("alpha.JSON");
		expect(screen.getByRole("option", { selected: true }).textContent).toBe(
			"alpha.JSON",
		);
		expect(
			(screen.getByRole("button", { name: "Open" }) as HTMLButtonElement)
				.disabled,
		).toBe(false);
		key("End");
		expect(focused()).toBe("zeta.json");
		key("ArrowDown");
		expect(focused()).toBe("zeta.json");
		key("Home");
		expect(focused()).toBe("sub");
		key("ArrowUp");
		expect(focused()).toBe("sub");
		// A folder is not something to open as a roadmap.
		expect(screen.queryByRole("option", { selected: true })).toBeNull();
		// One tab stop: the row the arrows last left.
		expect(screen.getAllByRole("option").map((el) => el.tabIndex)).toEqual([
			0, -1, -1,
		]);
	});

	it("answers with the file Enter is pressed on", async () => {
		const { answer } = await openDialog();
		key("ArrowDown");
		key("Enter");
		await expect(answer).resolves.toEqual({ path: "/work/alpha.JSON" });
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("enters a folder and comes back with Backspace, keeping focus in the list", async () => {
		await openDialog();
		// Enter on a folder row is the button's own click.
		act(() => {
			fireEvent.click(document.activeElement as Element);
		});
		await settle();
		expect(folderField().value).toBe("/work/sub");
		expect(rows()).toEqual(["deep.json"]);
		expect(focused()).toBe("deep.json");
		key("Backspace");
		await settle();
		expect(folderField().value).toBe("/work");
		expect(focused()).toBe("sub");
	});

	it("answers with the Open button, a double click, or Cancel", async () => {
		const { answer: byButton } = await openDialog();
		act(() => {
			fireEvent.click(screen.getByText("zeta.json"));
		});
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Open" }));
		});
		await expect(byButton).resolves.toEqual({ path: "/work/zeta.json" });
		cleanup();

		const { answer: byDoubleClick } = await openDialog();
		act(() => {
			fireEvent.doubleClick(screen.getByText("alpha.JSON"));
		});
		await expect(byDoubleClick).resolves.toEqual({ path: "/work/alpha.JSON" });
		cleanup();

		const { answer: cancelled } = await openDialog();
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		});
		await expect(cancelled).resolves.toEqual({ path: null });
	});

	it("answers cancelled on Escape", async () => {
		const { answer } = await openDialog();
		act(() => {
			fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
		});
		await expect(answer).resolves.toEqual({ path: null });
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("goes to a folder typed into the path field, and takes a typed file as the answer", async () => {
		const { answer } = await openDialog();
		act(() => {
			fireEvent.change(folderField(), { target: { value: " /work/sub " } });
		});
		act(() => {
			fireEvent.keyDown(folderField(), { key: "Enter" });
		});
		await settle();
		expect(listDir).toHaveBeenLastCalledWith("/work/sub");
		expect(rows()).toEqual(["deep.json"]);
		act(() => {
			fireEvent.change(folderField(), {
				target: { value: "/elsewhere/plan.json" },
			});
		});
		act(() => {
			fireEvent.keyDown(folderField(), { key: "Enter" });
		});
		await expect(answer).resolves.toEqual({ path: "/elsewhere/plan.json" });
	});

	it("shows the host's error for a folder it cannot read, and says when one is empty", async () => {
		await openDialog({ defaultPath: "/nope" });
		expect(screen.getByRole("alert").textContent).toBe("Cannot read /nope");
		expect(screen.queryAllByRole("option")).toEqual([]);
		act(() => {
			fireEvent.change(folderField(), { target: { value: "/work/empty" } });
		});
		act(() => {
			fireEvent.keyDown(folderField(), { key: "Enter" });
		});
		await settle();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByRole("listbox").textContent).toBe(
			"No folders or .json files here.",
		);
		// No row to take the focus: it stays where typing continues.
		expect(document.activeElement).toBe(folderField());
	});

	it("shows an error when the listing call itself fails", async () => {
		listDir.mockRejectedValueOnce(new Error("Connection to RoadRaven lost"));
		await openDialog();
		expect(screen.getByRole("alert").textContent).toBe(
			"Connection to RoadRaven lost",
		);
	});

	it("offers Up, Workspace and Home, each only where there is somewhere to go", async () => {
		usePathDialogStore.setState({
			places: { homeDir: "/", workspaceDir: "/work/sub", pathSeparator: "/" },
		});
		await openDialog();
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
		});
		await settle();
		expect(folderField().value).toBe("/work/sub");
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Up" }));
		});
		await settle();
		expect(folderField().value).toBe("/work");
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Home" }));
		});
		await settle();
		expect(folderField().value).toBe("/");
		expect(
			(screen.getByRole("button", { name: "Up" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
		cleanup();

		usePathDialogStore.setState({
			places: { homeDir: "", workspaceDir: null, pathSeparator: "/" },
		});
		await openDialog();
		expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Home" })).toBeNull();
	});

	it("shows a second request only after the first is answered", async () => {
		const { answer: first } = await openDialog({ title: "First" });
		let second: Promise<{ path: string | null }> | undefined;
		act(() => {
			second = pickPath({ mode: "open", title: "Second" });
		});
		expect(screen.getByRole("dialog").textContent).toContain("First");
		// Async: the second dialog mounts and asks for its listing in here.
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		});
		await expect(first).resolves.toEqual({ path: null });
		expect(screen.getByRole("dialog").textContent).toContain("Second");
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		});
		await expect(second).resolves.toEqual({ path: null });
	});
});

describe("PathDialog: save", () => {
	const nameField = () =>
		screen.getByLabelText("File name") as HTMLInputElement;
	const save = (params: Partial<PickParams> = {}) =>
		openDialog({ mode: "save", title: "Save roadmap as", ...params });

	it("starts on the name with its stem selected, in the asked-for folder", async () => {
		await save({ defaultPath: "/work/sub", defaultName: "plan.json" });
		expect(listDir).toHaveBeenCalledWith("/work/sub");
		expect(document.activeElement).toBe(nameField());
		expect(nameField().value.slice(0, nameField().selectionEnd ?? 0)).toBe(
			"plan",
		);
	});

	it("answers with folder + name on Enter, adding the extension when it is missing", async () => {
		const { answer } = await save();
		expect(nameField().value).toBe("roadmap.json");
		act(() => {
			fireEvent.change(nameField(), { target: { value: " q3-plan " } });
		});
		act(() => {
			fireEvent.keyDown(nameField(), { key: "Enter" });
		});
		await expect(answer).resolves.toEqual({ path: "/work/q3-plan.json" });
	});

	it("does not double the separator at the top of a drive", async () => {
		const { answer } = await save({ defaultPath: "/" });
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Save" }));
		});
		await expect(answer).resolves.toEqual({ path: "/roadmap.json" });
	});

	it("joins with the host's separator", async () => {
		usePathDialogStore.setState({
			places: { homeDir: "", workspaceDir: null, pathSeparator: "\\" },
		});
		listDir.mockResolvedValueOnce({
			path: "C:\\work",
			parent: "C:\\",
			entries: [],
		});
		const { answer } = await save();
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Save" }));
		});
		await expect(answer).resolves.toEqual({ path: "C:\\work\\roadmap.json" });
	});

	it("warns before replacing an existing file and replaces on the second ask", async () => {
		const { answer } = await save({ defaultName: "zeta.json" });
		act(() => {
			fireEvent.keyDown(nameField(), { key: "Enter" });
		});
		expect(screen.getByRole("alert").textContent).toContain(
			"zeta.json already exists",
		);
		expect(screen.getByRole("dialog")).toBeTruthy();
		// Typing another name takes the warning back.
		act(() => {
			fireEvent.change(nameField(), { target: { value: "zeta2" } });
		});
		expect(screen.queryByRole("alert")).toBeNull();
		act(() => {
			fireEvent.change(nameField(), { target: { value: "zeta" } });
		});
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Save" }));
		});
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "Replace" }));
		});
		await expect(answer).resolves.toEqual({ path: "/work/zeta.json" });
	});

	it("takes a clicked file's name, and arrow keys do not overwrite a typed one", async () => {
		await save();
		act(() => {
			fireEvent.change(nameField(), { target: { value: "mine.json" } });
		});
		act(() => {
			screen.getByText("alpha.JSON").closest("button")?.focus();
		});
		key("ArrowDown");
		expect(nameField().value).toBe("mine.json");
		key("Enter");
		expect(nameField().value).toBe("zeta.json");
		expect(screen.getByRole("dialog")).toBeTruthy();
	});

	it("cannot save without a name", async () => {
		await save();
		act(() => {
			fireEvent.change(nameField(), { target: { value: "  " } });
		});
		expect(
			(screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
		act(() => {
			fireEvent.keyDown(nameField(), { key: "Enter" });
		});
		expect(screen.getByRole("dialog")).toBeTruthy();
	});
});
