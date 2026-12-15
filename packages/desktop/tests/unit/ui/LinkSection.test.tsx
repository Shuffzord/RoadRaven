/** @vitest-environment jsdom */
// v0.9.3 — the side panel's Link section: branch, pull request number and
// verified commit, written through updateNodeGit. Labels and messages come
// from domContract.ts so a rename fails to compile instead of matching nothing.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import { SidePanel } from "../../../src/mainview/components/SidePanel";
import {
	LINK_BRANCH_LABEL,
	LINK_FIELD_ERRORS,
	LINK_HEAD_LABEL,
	LINK_PR_LABEL,
	LINK_SECTION_LABEL,
	LINK_UNLINK_LABEL,
} from "../../../src/mainview/lib/domContract";
import { useHistoryStore } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const LEGACY: Partial<RoadmapNode> = {
	metadata: { branch: "feat/x", pr: "209", head: "abc1234", owner: "ann" },
};
const MIGRATED: Partial<RoadmapNode> = {
	git: { branch: "feat/x", pr: 209, head: "abc1234" },
	metadata: { owner: "ann" },
};

const store = () => useRoadmapStore.getState();
const node = () => store().nodeIndex.get("n1") as RoadmapNode;

function seed(extra: Partial<RoadmapNode> = {}): void {
	const schema: RoadmapSchema = {
		version: "1.0",
		title: "Link",
		nodes: [{ id: "n1", title: "Node", status: "not-started", ...extra }],
	};
	store().loadSchema(schema, "/tmp/link.json");
	store().setSelectedNode("n1");
	useHistoryStore.getState().clear();
}

function openEditor(): void {
	render(<SidePanel isOpen onClose={vi.fn()} />);
	fireEvent.click(screen.getByLabelText("Edit node"));
}

const field = (label: string) =>
	screen.getByLabelText(label) as HTMLInputElement;

function commit(label: string, value: string): void {
	const input = field(label);
	fireEvent.change(input, { target: { value } });
	fireEvent.keyDown(input, { key: "Enter" });
}

/** The message rendered for a field: the element its aria-describedby names. */
function errorOf(label: string): string | null {
	const id = field(label).getAttribute("aria-describedby");
	return id ? (document.getElementById(id)?.textContent ?? null) : null;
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

describe("Link section — what it shows", () => {
	it.each([
		["legacy metadata", LEGACY],
		["migrated git field", MIGRATED],
	])("edit mode shows the same values for a %s node", (_name, extra) => {
		seed(extra);
		openEditor();
		expect(field(LINK_BRANCH_LABEL).value).toBe("feat/x");
		expect(field(LINK_PR_LABEL).value).toBe("209");
		expect(field(LINK_HEAD_LABEL).value).toBe("abc1234");
	});

	it.each([
		["legacy metadata", LEGACY],
		["migrated git field", MIGRATED],
	])("preview mode shows the link of a %s node", (_name, extra) => {
		seed(extra);
		render(<SidePanel isOpen onClose={vi.fn()} />);
		const section = screen.getByRole("region", { name: LINK_SECTION_LABEL });
		expect(within(section).getByText("feat/x")).toBeTruthy();
		expect(within(section).getByText("#209")).toBeTruthy();
		expect(within(section).getByText("abc1234")).toBeTruthy();
	});

	it("sits above the metadata section", () => {
		seed(MIGRATED);
		openEditor();
		const link = screen.getByRole("region", { name: LINK_SECTION_LABEL });
		const metadata = screen.getByText("METADATA");
		expect(
			link.compareDocumentPosition(metadata) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});
});

describe("Link section — commits", () => {
	it("Enter on the number writes node.git and drops the legacy keys", () => {
		seed(LEGACY);
		openEditor();
		commit(LINK_PR_LABEL, "210");
		expect(node().git).toEqual({ branch: "feat/x", pr: 210, head: "abc1234" });
		expect(node().metadata).toEqual({ owner: "ann" });
	});

	it("blur commits like Enter", () => {
		seed();
		openEditor();
		const input = field(LINK_BRANCH_LABEL);
		fireEvent.change(input, { target: { value: "fix/y" } });
		fireEvent.blur(input);
		expect(node().git).toEqual({ branch: "fix/y" });
	});

	it("Escape leaves edit mode without committing the draft", () => {
		seed(MIGRATED);
		openEditor();
		const input = field(LINK_PR_LABEL);
		fireEvent.change(input, { target: { value: "300" } });
		fireEvent.keyDown(input, { key: "Escape" });
		fireEvent.blur(input);
		expect(node().git?.pr).toBe(209);
		expect(screen.queryByLabelText(LINK_PR_LABEL)).toBeNull();
	});

	it("emptying a field deletes that key", () => {
		seed(MIGRATED);
		openEditor();
		commit(LINK_BRANCH_LABEL, "");
		expect(node().git).toEqual({ pr: 209, head: "abc1234" });
	});

	it.each([
		["number", LINK_PR_LABEL, "12a", LINK_FIELD_ERRORS.pr],
		["number zero", LINK_PR_LABEL, "0", LINK_FIELD_ERRORS.pr],
		["commit", LINK_HEAD_LABEL, "xyz", LINK_FIELD_ERRORS.head],
		["branch", LINK_BRANCH_LABEL, "a b", LINK_FIELD_ERRORS.branch],
	])("an invalid %s shows the error at its field and writes nothing", (_n, label, value, message) => {
		seed(LEGACY);
		openEditor();
		const before = structuredClone(node());
		commit(label, value);
		expect(node()).toEqual(before);
		expect(field(label).getAttribute("aria-invalid")).toBe("true");
		expect(errorOf(label)).toBe(message);
		// The refused text stays in the field for the user to correct.
		expect(field(label).value).toBe(value);
	});

	it("a corrected value clears the error", () => {
		seed();
		openEditor();
		commit(LINK_PR_LABEL, "x");
		commit(LINK_PR_LABEL, "7");
		expect(errorOf(LINK_PR_LABEL)).toBeNull();
		expect(node().git).toEqual({ pr: 7 });
	});

	it("Unlink removes the link and the legacy keys", () => {
		seed(LEGACY);
		openEditor();
		fireEvent.click(screen.getByRole("button", { name: LINK_UNLINK_LABEL }));
		expect(node().git).toBeUndefined();
		expect(node().metadata).toEqual({ owner: "ann" });
		expect(field(LINK_PR_LABEL).value).toBe("");
	});

	it("an unchanged value writes nothing", () => {
		seed(MIGRATED);
		openEditor();
		const revision = store().agentRevision;
		commit(LINK_PR_LABEL, "209");
		expect(store().agentRevision).toBe(revision);
		expect(useHistoryStore.getState().past).toHaveLength(0);
	});

	it("a later metadata edit does not bring the legacy keys back", () => {
		seed(LEGACY);
		openEditor();
		commit(LINK_PR_LABEL, "210");
		const owner = screen.getByDisplayValue("ann");
		fireEvent.change(owner, { target: { value: "bob" } });
		expect(node().metadata).toEqual({ owner: "bob" });
	});
});

describe("Link section — undo", () => {
	it("a panel edit undoes and redoes, legacy keys included", () => {
		seed(LEGACY);
		openEditor();
		const before = structuredClone(node());
		commit(LINK_PR_LABEL, "210");
		const after = structuredClone(node());
		act(() => {
			store().undo();
		});
		expect({ ...node(), updatedAt: undefined }).toEqual({
			...before,
			updatedAt: undefined,
		});
		expect(field(LINK_PR_LABEL).value).toBe("209");
		act(() => {
			store().redo();
		});
		expect(node().git).toEqual(after.git);
		expect(node().metadata).toEqual(after.metadata);
		expect(field(LINK_PR_LABEL).value).toBe("210");
	});
});

describe("Link section — the open metadata editor", () => {
	it("a link edit on a linked node keeps a legacy-named metadata key", () => {
		seed({
			git: { pr: 5 },
			metadata: { branch: "release-train", owner: "ann" },
		});
		openEditor();
		commit(LINK_HEAD_LABEL, "abcdef1");
		expect(node().metadata).toEqual({ branch: "release-train", owner: "ann" });
		fireEvent.change(screen.getByDisplayValue("ann"), {
			target: { value: "bob" },
		});
		expect(node().metadata).toEqual({ branch: "release-train", owner: "bob" });
	});

	it("unlinking a legacy link and then editing metadata keeps the keys gone", () => {
		seed(LEGACY);
		openEditor();
		fireEvent.click(screen.getByRole("button", { name: LINK_UNLINK_LABEL }));
		fireEvent.change(screen.getByDisplayValue("ann"), {
			target: { value: "bob" },
		});
		expect(node().metadata).toEqual({ owner: "bob" });
	});
});
