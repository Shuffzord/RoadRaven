/** @vitest-environment jsdom */
// The side panel's metadata editor while the user types (fx-review-fixes,
// item 2): a keystroke never remounts the editor, and a change made elsewhere
// (a link edit, Unlink, undo, an agent's write) still shows up in its rows.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import { SidePanel } from "../../../src/mainview/components/SidePanel";
import {
	LINK_PR_LABEL,
	LINK_UNLINK_LABEL,
	METADATA_ADD_ROW_LABEL,
	METADATA_KEY_PLACEHOLDER,
	METADATA_VALUE_PLACEHOLDER,
} from "../../../src/mainview/lib/domContract";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const store = () => useRoadmapStore.getState();
const node = () => store().nodeIndex.get("n1") as RoadmapNode;

function seed(metadata: Record<string, unknown>): void {
	const schema: RoadmapSchema = {
		version: "1.0",
		title: "Metadata",
		nodes: [{ id: "n1", title: "Node", status: "not-started", metadata }],
	};
	store().loadSchema(schema, "/tmp/metadata.json");
	store().setSelectedNode("n1");
	useHistoryStore.getState().clear();
}

function openEditor(): void {
	render(<SidePanel isOpen onClose={vi.fn()} />);
	fireEvent.click(screen.getByLabelText("Edit node"));
}

const keyInputs = () =>
	screen.getAllByPlaceholderText(
		METADATA_KEY_PLACEHOLDER,
	) as HTMLInputElement[];
const valueInputs = () =>
	screen.getAllByPlaceholderText(
		METADATA_VALUE_PLACEHOLDER,
	) as HTMLInputElement[];
const rowValues = () =>
	keyInputs().map((k, i) => [k.value, valueInputs()[i].value]);

/** Focuses the input, types `value` into it and returns it. */
function typeInto(input: HTMLInputElement, value: string): HTMLInputElement {
	input.focus();
	fireEvent.change(input, { target: { value } });
	return input;
}

function addEmptyRow(): void {
	fireEvent.click(screen.getByRole("button", { name: METADATA_ADD_ROW_LABEL }));
}

beforeEach(() => {
	resetStore();
});

afterEach(() => {
	document.body.innerHTML = "";
	resetStore();
	useHistoryStore.getState().clear();
	vi.restoreAllMocks();
});

const LEGACY = { branch: "feat/x", owner: "ann" };

describe("SidePanel metadata editor — typing keeps the editor", () => {
	it.each([
		["renaming the key branch", () => keyInputs()[0], "branc"],
		["clearing the branch value", () => valueInputs()[0], ""],
		["typing a space into the branch value", () => valueInputs()[0], "feat/x "],
	])("%s keeps focus and every row, the empty one included", (_name, pick, value) => {
		seed(LEGACY);
		openEditor();
		addEmptyRow();
		expect(keyInputs()).toHaveLength(3);

		const input = typeInto(pick(), value);

		expect(input.isConnected).toBe(true);
		expect(document.activeElement).toBe(input);
		expect(keyInputs()).toHaveLength(3);
	});

	it("typing pr then 5 into a new row keeps focus on the value input", () => {
		seed({ owner: "ann" });
		openEditor();
		addEmptyRow();
		typeInto(keyInputs()[1], "pr");
		const input = typeInto(valueInputs()[1], "5");

		expect(input.isConnected).toBe(true);
		expect(document.activeElement).toBe(input);
		expect(rowValues()).toEqual([
			["owner", "ann"],
			["pr", "5"],
		]);
	});
});

describe("SidePanel metadata editor — changes made elsewhere show up", () => {
	it("a link edit that migrates the legacy keys removes their rows", () => {
		seed({ ...LEGACY, pr: "209" });
		openEditor();
		fireEvent.change(screen.getByLabelText(LINK_PR_LABEL), {
			target: { value: "210" },
		});
		fireEvent.keyDown(screen.getByLabelText(LINK_PR_LABEL), { key: "Enter" });
		expect(rowValues()).toEqual([["owner", "ann"]]);
	});

	it("Unlink removes the legacy rows, and undo brings them back", () => {
		seed(LEGACY);
		openEditor();
		fireEvent.click(screen.getByRole("button", { name: LINK_UNLINK_LABEL }));
		expect(rowValues()).toEqual([["owner", "ann"]]);
		act(() => {
			store().undo();
		});
		expect(node().metadata).toEqual(LEGACY);
		expect(rowValues()).toEqual(Object.entries(node().metadata ?? {}));
	});

	it("an agent's metadata write replaces the rows", () => {
		seed({ owner: "ann" });
		openEditor();
		act(() => {
			store().updateNodeMetadata("n1", { owner: "bob", phase: "2" });
		});
		expect(rowValues()).toEqual([
			["owner", "bob"],
			["phase", "2"],
		]);
		expect(node().metadata).toEqual({ owner: "bob", phase: "2" });
	});
});
