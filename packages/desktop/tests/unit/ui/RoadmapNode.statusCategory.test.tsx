/** @vitest-environment jsdom */
// Status categories on the card, the outline and the event log (st-theme):
// a status without its own tokens takes its category's colours, tinted by
// statusConfig.color when set; the badge says the statusConfig label; the
// in-progress emphasis follows the active category, not the literal id.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../../packages/core/src/statusCategory";
import { STATUS_TOKENS } from "../../../../../shared/themeContract";
import { resetStore } from "../../helpers/resetStore";

vi.mock("../../../src/mainview/rpc", () => ({
	electroview: {
		rpc: {
			request: {
				saveSettings: vi.fn(() => Promise.resolve({ success: true })),
				loadSettings: vi.fn(() => Promise.resolve({ settings: {} })),
			},
		},
	},
}));

import { EventLogRow } from "../../../src/mainview/components/EventLogRow";
import { Outline } from "../../../src/mainview/components/Outline";
import { RoadmapNodeCard } from "../../../src/mainview/components/RoadmapNode";
import {
	NODE_CARD_ATTR,
	NODE_PROGRESS_ATTR,
	NODE_STATUS_CATEGORY_ATTR,
} from "../../../src/mainview/lib/domContract";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";

const INDEX_CSS = readFileSync(
	resolve(__dirname, "../../../src/mainview/index.css"),
	"utf8",
);

const SCHEMA: RoadmapSchema = {
	version: "1.0",
	title: "categories",
	statusConfig: [
		...NEW_ROADMAP_STATUS_CONFIG,
		{ id: "parked", label: "Parked for later", category: "waiting" },
		{ id: "tinted", label: "Tinted", category: "open", color: "#b48cff" },
		{ id: "shipped", label: "Shipped", category: "done" },
	],
	nodes: [
		{
			id: "root",
			title: "Root",
			status: "building",
			children: [
				{ id: "build", title: "Build leaf", status: "building" },
				{ id: "park", title: "Parked leaf", status: "parked" },
				{ id: "tint", title: "Tinted leaf", status: "tinted" },
				{ id: "ship", title: "Shipped leaf", status: "shipped" },
			],
		},
	],
};

function renderCard(nodeId: string, status: string) {
	const { container } = render(
		<RoadmapNodeCard nodeId={nodeId} title={nodeId} status={status} />,
	);
	const card = container.querySelector(`[${NODE_CARD_ATTR}="${nodeId}"]`);
	if (!card) throw new Error(`card ${nodeId} not rendered`);
	return card as HTMLElement;
}

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn() as never;
	useRoadmapStore.getState().loadSchema(SCHEMA, "/tmp/categories.json");
});

afterEach(() => {
	resetStore();
	vi.restoreAllMocks();
});

describe("card colours by category", () => {
	it("a custom waiting status without a colour uses the waiting (blocked) tokens", () => {
		const style = renderCard("park", "parked").getAttribute("style") ?? "";
		expect(style).toContain(`var(${STATUS_TOKENS.blocked.card}`);
		expect(style).not.toContain(STATUS_TOKENS["not-started"].ink);
	});

	it("a custom status with a colour paints colours derived from it, not a token", () => {
		const card = renderCard("tint", "tinted");
		expect(card.style.getPropertyValue("--node-stripe-color")).toMatch(
			/^#[0-9a-f]{6}$/,
		);
	});
});

describe("card progress", () => {
	it("counts every done-category status of the roadmap, not only completed", () => {
		const card = renderCard("root", "building");
		expect(card.querySelector(`[${NODE_PROGRESS_ATTR}]`)?.textContent).toBe(
			"1 / 4 done",
		);
	});
});

describe("card badge label", () => {
	it("shows the statusConfig label, not one made from the id", () => {
		renderCard("park", "parked");
		expect(screen.getByText("Parked for later")).toBeTruthy();
	});
});

describe("active emphasis", () => {
	it("marks the card with its status category", () => {
		expect(
			renderCard("build", "building").getAttribute(NODE_STATUS_CATEGORY_ATTR),
		).toBe("active");
		expect(
			renderCard("park", "parked").getAttribute(NODE_STATUS_CATEGORY_ATTR),
		).toBe("waiting");
	});

	it("index.css scales every active card, not only the literal in-progress", () => {
		expect(INDEX_CSS).toContain(`.node[${NODE_STATUS_CATEGORY_ATTR}="active"]`);
		expect(INDEX_CSS).not.toContain('.node[data-status="in-progress"]');
	});

	it("a leaf in another active status shows the last-event line", () => {
		act(() => {
			useRoadmapStore.setState({
				liveEventMeta: { build: { lastEventAt: Date.now() } },
			});
		});
		const card = renderCard("build", "building");
		expect(card.querySelector(`[${NODE_PROGRESS_ATTR}]`)?.textContent).toMatch(
			/^last event/,
		);
	});
});

describe("outline dot", () => {
	it("a custom waiting status gets the waiting ink", () => {
		render(<Outline collapsed={false} />);
		const row = screen.getByTitle("Parked leaf");
		const dot = row.querySelector("span[style*='background-color']");
		expect(dot?.getAttribute("style")).toContain(STATUS_TOKENS.blocked.ink);
	});
});

describe("event log badge", () => {
	it("shows the statusConfig label and the category ink", () => {
		const { container } = render(
			<ul>
				<EventLogRow
					row={{ nodeId: "park", status: "parked" } as never}
					isSelected={false}
					expanded={false}
					onClick={() => undefined}
					onToggleExpand={() => undefined}
				/>
			</ul>,
		);
		expect(screen.getByText("Parked for later")).toBeTruthy();
		expect(container.innerHTML).toContain(STATUS_TOKENS.blocked.ink);
	});
});
