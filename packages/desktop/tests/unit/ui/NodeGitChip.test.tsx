/** @vitest-environment jsdom */
// v0.9.3 — the card's link line: `#209` when there is a number, else the
// branch name, nothing without a link. With `git.repo` and a number it opens
// the pull request through the app's openExternal request.
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	GitLink,
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";

const { openExternal } = vi.hoisted(() => ({
	openExternal: vi.fn((_args: { url: string }) =>
		Promise.resolve({ ok: true }),
	),
}));
vi.mock("../../../src/mainview/rpc", () => ({
	electroview: { rpc: { request: { openExternal } } },
}));

import { gitChipText } from "../../../src/mainview/components/NodeGitChip";
import { RoadmapNodeCard } from "../../../src/mainview/components/RoadmapNode";
import {
	LINK_PR_OPEN_HINT,
	NODE_CARD_ATTR,
	NODE_GIT_CHIP_ATTR,
	openPullRequestLabel,
} from "../../../src/mainview/lib/domContract";
import { withoutHistory } from "../../../src/mainview/store/historyStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

function seed(extra: Partial<RoadmapNode> = {}): void {
	const schema: RoadmapSchema = {
		version: "1.0",
		title: "Chip",
		nodes: [{ id: "n1", title: "Node", status: "not-started", ...extra }],
	};
	useRoadmapStore.getState().loadSchema(schema, "/tmp/chip.json");
}

function chipOf(container: HTMLElement): HTMLElement | null {
	const card = container.querySelector(`[${NODE_CARD_ATTR}="n1"]`);
	return card?.querySelector(`[${NODE_GIT_CHIP_ATTR}]`) ?? null;
}

function renderCard(): HTMLElement {
	return render(
		<RoadmapNodeCard nodeId="n1" title="Node" status="not-started" />,
	).container;
}

afterEach(() => {
	resetStore();
	openExternal.mockClear();
	vi.restoreAllMocks();
});

describe("gitChipText", () => {
	it.each<[string, GitLink | undefined, string | null]>([
		["number", { pr: 209, branch: "feat/x" }, "#209"],
		["branch only", { branch: "feat/x" }, "feat/x"],
		["commit only", { head: "abc1234" }, null],
		["no link", undefined, null],
	])("%s", (_name, link, text) => {
		expect(gitChipText(link)).toBe(text);
	});
});

describe("NodeGitChip on the card", () => {
	it("shows the number under the title", () => {
		seed({ git: { pr: 209, branch: "feat/x" } });
		const chip = chipOf(renderCard());
		expect(chip?.textContent).toBe("#209");
	});

	it("shows the branch when there is no number, as plain text without the mark", () => {
		seed({ git: { branch: "feat/x" } });
		const chip = chipOf(renderCard());
		expect(chip?.textContent).toBe("feat/x");
		expect(chip?.tagName).not.toBe("BUTTON");
		expect(chip?.querySelector("svg")).toBeNull();
	});

	it("reads legacy metadata", () => {
		seed({ metadata: { pr: "12", branch: "old" } });
		expect(chipOf(renderCard())?.textContent).toBe("#12");
	});

	it("renders nothing without a link", () => {
		seed({ metadata: { owner: "ann" } });
		expect(chipOf(renderCard())).toBeNull();
	});

	it("re-renders when an agent writes the link through updateNodesBatch", () => {
		seed();
		const container = renderCard();
		expect(chipOf(container)).toBeNull();
		const dataKey = useRoadmapStore.getState().dataKey;
		act(() => {
			withoutHistory(() =>
				useRoadmapStore
					.getState()
					.updateNodesBatch([{ nodeId: "n1", git: { pr: 7 } }]),
			);
		});
		// In place: the tree snapshot did not change, only statusTick did.
		expect(useRoadmapStore.getState().dataKey).toBe(dataKey);
		expect(chipOf(container)?.textContent).toBe("#7");
		act(() => {
			withoutHistory(() =>
				useRoadmapStore
					.getState()
					.updateNodesBatch([{ nodeId: "n1", git: null }]),
			);
		});
		expect(chipOf(container)).toBeNull();
	});

	it("is a pill with the mark, not clickable, with the hint as title without a repository", () => {
		seed({ git: { pr: 209 } });
		const chip = chipOf(renderCard());
		expect(chip?.tagName).not.toBe("BUTTON");
		expect(chip?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
		// The tree's node group strokes its descendants black; the mark opts out.
		expect(chip?.querySelector("svg")?.getAttribute("stroke")).toBe("none");
		expect(chip?.textContent).toBe("#209");
		expect(chip?.getAttribute("title")).toBe(LINK_PR_OPEN_HINT);
		// Dimmed, so it reads as different from the pill that opens.
		expect(chip?.className).toContain("opacity-90");
		if (chip) fireEvent.click(chip);
		expect(openExternal).not.toHaveBeenCalled();
	});

	it("opens the pull request built from repo and number", async () => {
		seed({ git: { repo: "acme/app", pr: 209 } });
		const onSelect = vi.fn();
		const { container } = render(
			<RoadmapNodeCard
				nodeId="n1"
				title="Node"
				status="not-started"
				onSelect={onSelect}
			/>,
		);
		const chip = chipOf(container) as HTMLElement;
		expect(chip.tagName).toBe("BUTTON");
		expect(chip.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
		expect(chip.textContent).toBe("#209");
		expect(chip.className).not.toContain("opacity-90");
		expect(chip.className).toContain("cursor-pointer");
		expect(chip.getAttribute("aria-label")).toBe(
			openPullRequestLabel("acme/app", 209),
		);
		expect(chip.getAttribute("tabindex")).toBe("-1");
		fireEvent.click(chip);
		await vi.waitFor(() =>
			expect(openExternal).toHaveBeenCalledWith({
				url: "https://github.com/acme/app/pull/209",
			}),
		);
		// The click is the chip's, not a card selection.
		expect(onSelect).not.toHaveBeenCalled();
	});
});
