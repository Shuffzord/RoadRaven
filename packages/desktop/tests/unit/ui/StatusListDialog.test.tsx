/** @vitest-environment jsdom */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../../packages/core/src/statusCategory";

const { revealMock } = vi.hoisted(() => ({ revealMock: vi.fn() }));

vi.mock(
	"../../../src/mainview/hooks/useFileActions",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("../../../src/mainview/hooks/useFileActions")
		>()),
		revealInFolder: revealMock,
	}),
);

import { useStatusColors } from "../../../src/mainview/components/RoadmapNode";
import {
	openStatusListDialog,
	STATUS_LIST_COPY,
	StatusListDialog,
	useStatusListDialogStore,
} from "../../../src/mainview/components/StatusListDialog";
import {
	SHOW_FILE_IN_FOLDER_LABEL,
	STATUS_LIST_TITLE,
} from "../../../src/mainview/lib/domContract";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

afterEach(() => {
	act(() => openStatusListDialog(false));
	resetStore();
	revealMock.mockReset();
});

function load(
	statusConfig: RoadmapSchema["statusConfig"],
	filePath: string | null = "/tmp/plan.json",
) {
	useRoadmapStore.getState().loadSchema(
		{
			version: "1.0",
			title: "Plan",
			...(statusConfig ? { statusConfig } : {}),
			nodes: [{ id: "root", title: "Root", status: "not-started" }],
		},
		filePath,
	);
}

function openDialog(): HTMLElement {
	render(<StatusListDialog />);
	act(() => openStatusListDialog(true));
	return screen.getByRole("dialog", { name: STATUS_LIST_TITLE });
}

/** Each row's cells as text: colour (empty), label, id, category, key. */
function rows(dialog: HTMLElement): string[][] {
	return Array.from(dialog.querySelectorAll("tbody tr"), (tr) =>
		Array.from(tr.querySelectorAll("td"), (td) => td.textContent ?? ""),
	);
}

describe("StatusListDialog", () => {
	it("lists a new roadmap's five statuses in order with their categories and keys", () => {
		load([...NEW_ROADMAP_STATUS_CONFIG]);
		const dialog = openDialog();
		expect(rows(dialog)).toEqual([
			["", "Not Started", "not-started", "open", "1"],
			["", "Building", "building", "active", "2"],
			["", "Review", "review", "active", "3"],
			["", "Blocked", "blocked", "waiting", "4"],
			["", "Completed", "completed", "done", "5"],
		]);
		expect(dialog.textContent).toContain(STATUS_LIST_COPY.own);
		expect(dialog.textContent).toContain(STATUS_LIST_COPY.where);
	});

	it("shows the built-in four for a roadmap without a list of its own, and says so", () => {
		load(undefined);
		const dialog = openDialog();
		expect(rows(dialog).map((r) => r.slice(1, 4))).toEqual([
			["Not Started", "not-started", "open"],
			["In Progress", "in-progress", "active"],
			["Completed", "completed", "done"],
			["Blocked", "blocked", "waiting"],
		]);
		expect(dialog.textContent).toContain(STATUS_LIST_COPY.builtIn);
		expect(dialog.textContent).not.toContain(STATUS_LIST_COPY.own);
	});

	it("shows a status's own colour, the one its card uses", () => {
		load([
			{ id: "not-started", label: "Not Started", category: "open" },
			{ id: "parked", label: "Parked", color: "#8a6d3b", category: "waiting" },
		]);
		function Probe() {
			return (
				<span
					data-testid="probe"
					style={{ background: useStatusColors("parked").card }}
				/>
			);
		}
		render(<Probe />);
		const dialog = openDialog();
		const swatch = dialog.querySelector<HTMLElement>(
			'[data-status-row="parked"] [data-status-swatch]',
		);
		const cardColour = screen.getByTestId("probe").style.background;
		expect(cardColour).not.toBe("");
		expect(cardColour).not.toContain("var(");
		expect(swatch?.style.background).toBe(cardColour);
		const open = dialog.querySelector<HTMLElement>(
			'[data-status-row="not-started"] [data-status-swatch]',
		);
		expect(open?.style.background).not.toBe(cardColour);
	});

	it("reveals a saved roadmap's file with the reveal action", () => {
		load(undefined, "/tmp/plan.json");
		const dialog = openDialog();
		const button = within(dialog).getByRole("button", {
			name: SHOW_FILE_IN_FOLDER_LABEL,
		});
		expect(button).toHaveProperty("disabled", false);
		fireEvent.click(button);
		expect(revealMock).toHaveBeenCalledTimes(1);
		expect(dialog.textContent).not.toContain(STATUS_LIST_COPY.unsaved);
	});

	it("disables the reveal button for a roadmap that was never saved and says to save first", () => {
		load(undefined, null);
		const dialog = openDialog();
		const button = within(dialog).getByRole("button", {
			name: SHOW_FILE_IN_FOLDER_LABEL,
		});
		expect(button).toHaveProperty("disabled", true);
		fireEvent.click(button);
		expect(revealMock).not.toHaveBeenCalled();
		expect(dialog.textContent).toContain(STATUS_LIST_COPY.unsaved);

		// It looks disabled: fainter than, and a different cursor from, the
		// same button once the roadmap has a file.
		const unsavedLook = {
			opacity: Number(button.style.opacity),
			cursor: button.style.cursor,
		};
		act(() => load(undefined, "/tmp/plan.json"));
		const saved = within(dialog).getByRole("button", {
			name: SHOW_FILE_IN_FOLDER_LABEL,
		});
		expect(saved).toHaveProperty("disabled", false);
		expect(unsavedLook.opacity).toBeLessThan(Number(saved.style.opacity));
		expect(unsavedLook.cursor).toBe("not-allowed");
		expect(saved.style.cursor).not.toBe(unsavedLook.cursor);
	});

	it("closes on Escape and on the Close button", () => {
		load(undefined);
		const dialog = openDialog();
		fireEvent.keyDown(dialog, { key: "Escape" });
		expect(useStatusListDialogStore.getState().open).toBe(false);
		expect(screen.queryByRole("dialog")).toBeNull();

		act(() => openStatusListDialog(true));
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(useStatusListDialogStore.getState().open).toBe(false);
	});
});
