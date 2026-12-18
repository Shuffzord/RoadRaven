/** @vitest-environment jsdom */
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../../packages/core/src/statusCategory";
import { STATUS_TOKENS } from "../../../../../shared/themeContract";
import { SidePanel } from "../../../src/mainview/components/SidePanel";
import {
	COPY_NOTES_LABEL,
	NOTES_COPIED_LABEL,
} from "../../../src/mainview/lib/domContract";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const ROOT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const CHILD_ID = "11111111-2222-4333-8444-555555555555";

function makeSchema(
	overrides: Partial<RoadmapSchema> = {},
	nodeOverrides: Partial<{
		title: string;
		type: string;
		notes: string;
		metadata: Record<string, unknown>;
	}> = {},
): RoadmapSchema {
	return {
		version: "1.0",
		title: "Edit Mode Test",
		statusConfig: [
			{ id: "not-started", label: "Not Started" },
			{ id: "in-progress", label: "In Progress" },
			{ id: "completed", label: "Completed" },
			{ id: "blocked", label: "Blocked" },
		],
		typeConfig: [
			{ id: "epic", label: "Epic" },
			{ id: "task", label: "Task" },
		],
		nodes: [
			{
				id: ROOT_ID,
				title: nodeOverrides.title ?? "Root",
				status: "not-started",
				type: nodeOverrides.type,
				notes: nodeOverrides.notes,
				metadata: nodeOverrides.metadata,
				children: [{ id: CHILD_ID, title: "Child", status: "in-progress" }],
			},
		],
		...overrides,
	};
}

function seedStore(
	overrides: Partial<RoadmapSchema> = {},
	nodeOverrides: Partial<{
		title: string;
		type: string;
		notes: string;
		metadata: Record<string, unknown>;
	}> = {},
	selectedId = ROOT_ID,
): void {
	const schema = makeSchema(overrides, nodeOverrides);
	useRoadmapStore.getState().loadSchema(schema, "/tmp/test.json");
	useRoadmapStore.getState().setSelectedNode(selectedId);
}

/** A left press on the dropdown's trigger, the way Radix DropdownMenu opens. */
function openMenu(name: string): HTMLElement {
	const trigger = screen.getByRole("button", { name });
	fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
	return trigger;
}

function menuOptions(name: string): (string | null)[] {
	openMenu(name);
	// The label text node; the checked option's ✓ indicator follows it.
	return screen
		.getAllByRole("menuitemradio")
		.map((el) => el.firstChild?.textContent ?? null);
}

function pick(name: string, option: string): void {
	openMenu(name);
	fireEvent.click(screen.getByRole("menuitemradio", { name: option }));
}

beforeEach(() => {
	vi.restoreAllMocks();
	resetStore();
});

afterEach(() => {
	document.body.innerHTML = "";
	vi.restoreAllMocks();
});

describe("SidePanel — edit mode", () => {
	it("opens in preview mode; title renders as h2 (not input)", () => {
		seedStore({}, { title: "My Root" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		const h2s = screen.getAllByRole("heading", { level: 2 });
		expect(h2s.some((h) => h.textContent === "My Root")).toBe(true);
		expect(screen.queryByLabelText("Title")).toBeNull();
	});

	it("clicking the title value switches to edit mode (title becomes input)", () => {
		seedStore({}, { title: "My Root" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByText("My Root"));
		const input = screen.getByLabelText("Title") as HTMLInputElement;
		expect(input).toBeTruthy();
		expect(input.value).toBe("My Root");
	});

	it("clicking the [E] Edit node button switches to edit mode", () => {
		seedStore({}, { title: "My Root" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		expect(screen.getByLabelText("Title")).toBeTruthy();
	});

	it("edit mode shows 'Editing' label in panel header", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		expect(screen.getByText("Editing")).toBeTruthy();
	});

	it("editing title fires renameNode on Enter", () => {
		seedStore({}, { title: "Old Title" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		const input = screen.getByLabelText("Title") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "New Title" } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(useRoadmapStore.getState().nodeIndex.get(ROOT_ID)?.title).toBe(
			"New Title",
		);
	});

	it("status dropdown renders options from schema.statusConfig", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		expect(menuOptions("Status")).toEqual([
			"Not Started",
			"In Progress",
			"Completed",
			"Blocked",
		]);
	});

	it("status dropdown falls back to built-in statuses when schema.statusConfig absent", () => {
		seedStore({ statusConfig: undefined });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		expect(menuOptions("Status")).toHaveLength(4);
	});

	it("opening Status and picking In Progress sets the node in-progress", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		pick("Status", "In Progress");
		expect(screen.queryByRole("menu")).toBeNull();
		expect(useRoadmapStore.getState().nodeIndex.get(ROOT_ID)?.status).toBe(
			"in-progress",
		);
	});

	it("lists a custom roadmap's statuses by label in config order, and picking one sets it", () => {
		seedStore({
			statusConfig: [
				{ id: "todo", label: "To do", category: "open" },
				{ id: "review", label: "In Review", category: "active" },
				{ id: "shipped", label: "Shipped", category: "done" },
			],
		});
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		// The root's not-started is not in this list: it stays the current value.
		expect(menuOptions("Status")).toEqual([
			"To do",
			"In Review",
			"Shipped",
			"Not Started",
		]);
		fireEvent.click(screen.getByRole("menuitemradio", { name: "In Review" }));
		expect(useRoadmapStore.getState().nodeIndex.get(ROOT_ID)?.status).toBe(
			"review",
		);
	});

	it("keeps a status the roadmap does not declare as the current value until it changes", () => {
		seedStore({ statusConfig: [...NEW_ROADMAP_STATUS_CONFIG] }, {}, CHILD_ID);
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		expect(
			screen.getByRole("button", { name: "Status" }).textContent,
		).toContain("In Progress");
		expect(menuOptions("Status")).toEqual([
			"Not Started",
			"Building",
			"Review",
			"Blocked",
			"Completed",
			"In Progress",
		]);
		const checked = screen.getByRole("menuitemradio", { checked: true });
		expect(checked.firstChild?.textContent).toBe("In Progress");
		fireEvent.click(screen.getByRole("menuitemradio", { name: "Building" }));
		expect(useRoadmapStore.getState().nodeIndex.get(CHILD_ID)?.status).toBe(
			"building",
		);
		expect(menuOptions("Status")).not.toContain("In Progress");
	});

	it("preview shows a custom status by its label in its category colour", () => {
		seedStore({
			statusConfig: [
				...NEW_ROADMAP_STATUS_CONFIG,
				{ id: "parked", label: "Parked for later", category: "waiting" },
			],
		});
		act(() => useRoadmapStore.getState().updateNodeStatus(ROOT_ID, "parked"));
		const { container } = render(<SidePanel isOpen onClose={vi.fn()} />);
		expect(screen.getByText("Parked for later")).toBeTruthy();
		expect(container.innerHTML).toContain(STATUS_TOKENS.blocked.ink);
	});

	it("type dropdown renders typeConfig options when present", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		const labels = menuOptions("Type");
		expect(labels).toContain("(none)");
		expect(labels).toContain("Epic");
		expect(labels).toContain("Task");
	});

	it("type field is freeform input when typeConfig absent", () => {
		seedStore({ typeConfig: undefined });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		const typeEl = screen.getByLabelText("Type") as HTMLElement;
		expect(typeEl.tagName).toBe("INPUT");
	});

	it("Escape clears edit mode without committing", () => {
		seedStore({}, { title: "Stay" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		const input = screen.getByLabelText("Title") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "Changed" } });
		fireEvent.keyDown(document, { key: "Escape" });
		expect(useRoadmapStore.getState().nodeIndex.get(ROOT_ID)?.title).toBe(
			"Stay",
		);
		expect(screen.queryByLabelText("Title")).toBeNull();
	});

	it("selecting a new type calls updateNodeType and flashes", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));

		pick("Type", "Task");

		expect(useRoadmapStore.getState().nodeIndex.get(ROOT_ID)?.type).toBe(
			"task",
		);
		expect(screen.getByText("saved")).toBeTruthy();
	});

	it("editing a metadata value calls updateNodeMetadata and flashes", () => {
		seedStore({}, { metadata: { priority: "high" } });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));

		fireEvent.change(screen.getByPlaceholderText("value"), {
			target: { value: "low" },
		});

		expect(useRoadmapStore.getState().nodeIndex.get(ROOT_ID)?.metadata).toEqual(
			{
				priority: "low",
			},
		);
		expect(screen.getByText("saved")).toBeTruthy();
	});

	it("metadata editor renders in edit mode with existing metadata", () => {
		seedStore({}, { metadata: { priority: "high" } });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		const keyInput = screen.getByPlaceholderText("key") as HTMLInputElement;
		expect(keyInput.value).toBe("priority");
	});

	it("pressing E enters edit mode when no text input is focused", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		expect(screen.queryByLabelText("Title")).toBeNull();
		fireEvent.keyDown(window, { key: "e" });
		expect(screen.getByLabelText("Title")).toBeTruthy();
	});

	it("pressing E does NOT enter edit mode when an input is focused", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		const textbox = document.createElement("input");
		document.body.appendChild(textbox);
		textbox.focus();
		fireEvent.keyDown(window, { key: "e" });
		expect(screen.queryByLabelText("Title")).toBeNull();
	});

	it("pressing E does NOT enter edit mode when modifier held (Ctrl+E reserved)", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.keyDown(window, { key: "e", ctrlKey: true });
		expect(screen.queryByLabelText("Title")).toBeNull();
	});

	it("does NOT render the always-on Saved pill (per UAT feedback)", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		expect(screen.queryByText("Saved")).toBeNull();
		expect(screen.queryByText("saved")).toBeNull();
	});

	it("flashes 'saved' next to TITLE label after Enter commit", () => {
		seedStore({}, { title: "Old" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		const input = screen.getByLabelText("Title") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "New" } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(screen.getByText("saved")).toBeTruthy();
	});

	it("flash disappears after FLASH_MS (2000ms)", () => {
		vi.useFakeTimers();
		try {
			seedStore({}, { title: "Old" });
			render(<SidePanel isOpen onClose={vi.fn()} />);
			fireEvent.click(screen.getByLabelText("Edit node"));
			const input = screen.getByLabelText("Title") as HTMLInputElement;
			fireEvent.change(input, { target: { value: "New" } });
			fireEvent.keyDown(input, { key: "Enter" });
			expect(screen.getByText("saved")).toBeTruthy();
			act(() => {
				vi.advanceTimersByTime(2100);
			});
			expect(screen.queryByText("saved")).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it("flashes 'saved' next to STATUS label after dropdown change", () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		pick("Status", "In Progress");
		expect(screen.getByText("saved")).toBeTruthy();
	});

	it("Escape closes an open Status menu and keeps edit mode", async () => {
		seedStore();
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		const trigger = openMenu("Status");
		fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
		expect(screen.queryByRole("menu")).toBeNull();
		expect(screen.getByLabelText("Title")).toBeTruthy();
		await waitFor(() => expect(document.activeElement).toBe(trigger));
	});

	it("switching to a different node with the SAME title still resets edit mode", () => {
		// Reproduces the PR-feedback bug: useEffect dep was selectedNode.title,
		// so two same-titled nodes wouldn't trigger a reset. Now keyed on id.
		const A_ID = "11111111-2222-4333-8444-555555555555";
		const B_ID = "22222222-3333-4444-8555-666666666666";
		useRoadmapStore.getState().loadSchema(
			{
				version: "1.0",
				title: "Same-Title Test",
				statusConfig: [
					{ id: "not-started", label: "Not Started" },
					{ id: "in-progress", label: "In Progress" },
					{ id: "completed", label: "Completed" },
					{ id: "blocked", label: "Blocked" },
				],
				nodes: [
					{
						id: ROOT_ID,
						title: "Root",
						status: "not-started",
						children: [
							{ id: A_ID, title: "Foo", status: "not-started" },
							{ id: B_ID, title: "Foo", status: "not-started" },
						],
					},
				],
			},
			"/tmp/test.json",
		);
		useRoadmapStore.getState().setSelectedNode(A_ID);
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Edit node"));
		expect(screen.getByLabelText("Title")).toBeTruthy();
		act(() => {
			useRoadmapStore.getState().setSelectedNode(B_ID);
		});
		expect(screen.queryByLabelText("Title")).toBeNull();
	});

	// v0.8.1 Phase 5: `E` is one keystroke to retype a node's name, and leaving
	// edit mode never drops the keyboard user on <body>. The branches live in
	// hooks/useEditModeFocus.ts (SidePanel is already fallow's 34/40 hot spot);
	// these cases pin the contract through the real component.
	it("pressing E focuses the title input and selects its text", () => {
		seedStore({}, { title: "My Root" });
		render(<SidePanel isOpen onClose={vi.fn()} />);

		fireEvent.keyDown(window, { key: "e" });

		const input = screen.getByLabelText("Title") as HTMLInputElement;
		expect(document.activeElement).toBe(input);
		expect(input.selectionStart).toBe(0);
		expect(input.selectionEnd).toBe("My Root".length);
	});

	it("Escape hands focus back to where the user came from", () => {
		seedStore({}, { title: "Stay" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		const card = document.createElement("div");
		card.setAttribute("data-source-id", ROOT_ID);
		card.tabIndex = 0;
		document.body.appendChild(card);
		card.focus();

		fireEvent.keyDown(window, { key: "e" });
		fireEvent.keyDown(document, { key: "Escape" });

		expect(screen.queryByLabelText("Title")).toBeNull();
		expect(document.activeElement).toBe(card);
	});

	it("committing with Enter hands focus back the same way", () => {
		seedStore({}, { title: "Old" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		const card = document.createElement("div");
		card.setAttribute("data-source-id", ROOT_ID);
		card.tabIndex = 0;
		document.body.appendChild(card);
		card.focus();

		fireEvent.keyDown(window, { key: "e" });
		const input = screen.getByLabelText("Title") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "New" } });
		fireEvent.keyDown(input, { key: "Enter" });

		expect(useRoadmapStore.getState().nodeIndex.get(ROOT_ID)?.title).toBe(
			"New",
		);
		expect(document.activeElement).toBe(card);
	});

	it("does not steal focus when the user leaves edit mode from elsewhere", () => {
		seedStore({}, { title: "Stay" });
		render(<SidePanel isOpen onClose={vi.fn()} />);
		const card = document.createElement("div");
		card.setAttribute("data-source-id", ROOT_ID);
		card.tabIndex = 0;
		document.body.appendChild(card);
		card.focus();
		fireEvent.keyDown(window, { key: "e" });
		const elsewhere = document.createElement("input");
		document.body.appendChild(elsewhere);
		elsewhere.focus();

		fireEvent.keyDown(document, { key: "Escape" });

		expect(document.activeElement).toBe(elsewhere);
	});

	it("copy-ID button still works in preview mode (Phase 2 regression check)", async () => {
		seedStore();
		const mockWrite = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: mockWrite },
			writable: true,
			configurable: true,
		});
		render(<SidePanel isOpen onClose={vi.fn()} />);
		fireEvent.click(screen.getByLabelText("Copy node ID"));
		expect(mockWrite).toHaveBeenCalledWith(ROOT_ID);
		// Let the clipboard write settle so its "copied" update lands in act().
		await act(() => Promise.resolve());
	});

	describe("Copy notes button", () => {
		const NOTES = "**Do:**\n```\nuv sync --all-extras\n```";

		function mockClipboard() {
			const mockWrite = vi.fn().mockResolvedValue(undefined);
			Object.defineProperty(navigator, "clipboard", {
				value: { writeText: mockWrite },
				writable: true,
				configurable: true,
			});
			return mockWrite;
		}

		it("writes the raw notes markdown to the clipboard", async () => {
			seedStore({}, { notes: NOTES });
			const mockWrite = mockClipboard();
			render(<SidePanel isOpen onClose={vi.fn()} />);
			await act(async () => {
				fireEvent.click(screen.getByLabelText(COPY_NOTES_LABEL));
			});
			expect(mockWrite).toHaveBeenCalledWith(NOTES);
		});

		it("switches its accessible name to the confirmation after a click", async () => {
			seedStore({}, { notes: NOTES });
			mockClipboard();
			render(<SidePanel isOpen onClose={vi.fn()} />);
			await act(async () => {
				fireEvent.click(screen.getByLabelText(COPY_NOTES_LABEL));
			});
			expect(screen.getByLabelText(NOTES_COPIED_LABEL)).toBeTruthy();
		});

		it("is disabled when the node has no notes", () => {
			seedStore();
			render(<SidePanel isOpen onClose={vi.fn()} />);
			const button = screen.getByLabelText(
				COPY_NOTES_LABEL,
			) as HTMLButtonElement;
			expect(button.disabled).toBe(true);
		});

		it("is disabled when the notes are only whitespace", () => {
			seedStore({}, { notes: "  \n\t " });
			render(<SidePanel isOpen onClose={vi.fn()} />);
			const button = screen.getByLabelText(
				COPY_NOTES_LABEL,
			) as HTMLButtonElement;
			expect(button.disabled).toBe(true);
		});

		it("is not rendered in edit mode and does not take the F6 marker", () => {
			seedStore({}, { notes: NOTES });
			render(<SidePanel isOpen onClose={vi.fn()} />);
			expect(
				screen
					.getByLabelText(COPY_NOTES_LABEL)
					.hasAttribute("data-panel-focus"),
			).toBe(false);
			fireEvent.click(screen.getByLabelText("Edit node"));
			expect(screen.queryByLabelText(COPY_NOTES_LABEL)).toBeNull();
		});
	});

	// Test audit gap (2026-09-21): lib/focusHandoff.ts looks up
	// `[data-panel-focus]` inside `aside[aria-label="Node details"]` to know
	// where F6 lands in the panel — both selectors are module-private (not
	// exported), so the literals are asserted directly here rather than
	// imported. Pins that the REAL SidePanel renders the marker on the
	// control focusHandoff.ts expects, in both preview and edit mode.
	describe("data-panel-focus target (focusHandoff.ts)", () => {
		function panelFocusTarget(): Element | null {
			return (
				document
					.querySelector('aside[aria-label="Node details"]')
					?.querySelector("[data-panel-focus]") ?? null
			);
		}

		it("marks the Edit node button in preview mode", () => {
			seedStore();
			render(<SidePanel isOpen onClose={vi.fn()} />);
			expect(panelFocusTarget()).toBe(screen.getByLabelText("Edit node"));
		});

		it("marks the Title input in edit mode", () => {
			seedStore();
			render(<SidePanel isOpen onClose={vi.fn()} />);
			fireEvent.click(screen.getByLabelText("Edit node"));
			expect(panelFocusTarget()).toBe(screen.getByLabelText("Title"));
		});
	});
});
