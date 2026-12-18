/** @vitest-environment jsdom */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import {
	LEGACY_STATUS_CONFIG,
	NEW_ROADMAP_STATUS_CONFIG,
} from "../../../../../packages/core/src/statusCategory";
import {
	openStatusListDialog,
	StatusListDialog,
	useStatusListDialogStore,
} from "../../../src/mainview/components/StatusListDialog";
import {
	STATUS_LIST_SAVE_LABEL,
	STATUS_LIST_TEXT_LABEL,
	STATUS_LIST_TITLE,
} from "../../../src/mainview/lib/domContract";
import { STATUS_LIST_MESSAGES } from "../../../src/mainview/lib/statusListEdit";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

afterEach(() => {
	act(() => openStatusListDialog(false));
	resetStore();
	useHistoryStore.getState().clear();
});

function load(statusConfig: RoadmapSchema["statusConfig"]) {
	useRoadmapStore.getState().loadSchema(
		{
			version: "1.0",
			title: "Plan",
			...(statusConfig ? { statusConfig } : {}),
			nodes: [{ id: "root", title: "Root", status: "not-started" }],
		},
		"/tmp/plan.json",
	);
}

function openDialog(): HTMLElement {
	render(<StatusListDialog />);
	act(() => openStatusListDialog(true));
	return screen.getByRole("dialog", { name: STATUS_LIST_TITLE });
}

const textArea = (dialog: HTMLElement) =>
	within(dialog).getByRole<HTMLTextAreaElement>("textbox", {
		name: STATUS_LIST_TEXT_LABEL,
	});
const type = (dialog: HTMLElement, value: string) =>
	fireEvent.change(textArea(dialog), { target: { value } });
const save = (dialog: HTMLElement) =>
	fireEvent.click(
		within(dialog).getByRole("button", { name: STATUS_LIST_SAVE_LABEL }),
	);
const isOpen = () => useStatusListDialogStore.getState().open;

describe("StatusListDialog", () => {
	it("fills the text area with a roadmap's own list as pretty-printed JSON", () => {
		load([...NEW_ROADMAP_STATUS_CONFIG]);
		const dialog = openDialog();
		expect(textArea(dialog).value).toBe(
			JSON.stringify(NEW_ROADMAP_STATUS_CONFIG, null, 2),
		);
		expect(dialog.querySelector("table")).toBeNull();
	});

	it("fills it with the built-in four for a roadmap without a list of its own", () => {
		load(undefined);
		const dialog = openDialog();
		expect(JSON.parse(textArea(dialog).value)).toEqual(LEGACY_STATUS_CONFIG);
	});

	it("shows the message for broken text, leaves the store untouched and stays open", () => {
		load(undefined);
		const before = useRoadmapStore.getState().schema;
		const dialog = openDialog();
		type(dialog, "[{ oops");
		save(dialog);
		expect(within(dialog).getByRole("alert").textContent).toBe(
			STATUS_LIST_MESSAGES.notJson,
		);
		expect(useRoadmapStore.getState().schema).toBe(before);
		expect(isOpen()).toBe(true);
	});

	it("saves a valid change to the store and closes", () => {
		load(undefined);
		const dialog = openDialog();
		const list = [
			...LEGACY_STATUS_CONFIG,
			{ id: "parked", label: "Parked", category: "waiting" },
		];
		type(dialog, JSON.stringify(list));
		save(dialog);
		expect(useRoadmapStore.getState().schema?.statusConfig).toEqual(list);
		expect(isOpen()).toBe(false);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("closes on Save with unchanged text and writes nothing, history kept", () => {
		load([...NEW_ROADMAP_STATUS_CONFIG]);
		useRoadmapStore.getState().updateNodeNotes("root", "kept");
		const before = useRoadmapStore.getState();
		const dialog = openDialog();
		save(dialog);
		const after = useRoadmapStore.getState();
		expect(isOpen()).toBe(false);
		expect(after.schema).toBe(before.schema);
		expect(after.schema?.statusConfig).toBe(before.schema?.statusConfig);
		expect(after.statusTick).toBe(before.statusTick);
		expect(useHistoryStore.getState().past).toHaveLength(1);
	});

	it("closes on Cancel and on Escape without a change", () => {
		load(undefined);
		const before = useRoadmapStore.getState().schema;
		let dialog = openDialog();
		type(dialog, "[]");
		fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
		expect(isOpen()).toBe(false);
		expect(useRoadmapStore.getState().schema).toBe(before);

		act(() => openStatusListDialog(true));
		dialog = screen.getByRole("dialog", { name: STATUS_LIST_TITLE });
		// A fresh open starts from the roadmap's list, not the cancelled text.
		expect(JSON.parse(textArea(dialog).value)).toEqual(LEGACY_STATUS_CONFIG);
		type(dialog, "[]");
		fireEvent.keyDown(dialog, { key: "Escape" });
		expect(isOpen()).toBe(false);
		expect(useRoadmapStore.getState().schema).toBe(before);
	});
});
