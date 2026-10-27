import type { TUI } from "@earendil-works/pi-tui";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type DemoState, demoData, loadPalette } from "../src/demo";
import { type PaneActions, RoadRavenPane, statusText } from "../src/pane";

const tui = { requestRender: vi.fn() } as unknown as TUI;
const ESC = "\x1b";
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping colour escapes is the point
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

let panes: RoadRavenPane[] = [];
afterEach(() => {
	for (const p of panes) p.dispose();
	panes = [];
});

function makePane(state: DemoState = "normal", maxRows = 200) {
	const actions: PaneActions = {
		editItemNote: vi.fn(),
		editNote: vi.fn(),
		send: vi.fn(),
		start: vi.fn(),
		goTo: vi.fn(),
		retry: vi.fn(),
		unfocus: vi.fn(),
		changed: vi.fn(),
	};
	const pane = new RoadRavenPane(
		tui,
		demoData(state),
		loadPalette("amber"),
		actions,
		{
			still: true,
			maxRows: () => maxRows,
		},
	);
	panes.push(pane);
	return { pane, actions };
}

describe("RoadRavenPane render", () => {
	test.each([40, 60, 80, 120])("every line fits %i columns", (width) => {
		const { pane } = makePane();
		for (const line of pane.render(width))
			expect(visibleWidth(line)).toBe(width);
	});

	test.each([
		"connecting",
		"offline",
		"noFile",
		"tooLarge",
		"other",
		"empty",
	] as const)("%s fits 60 columns", (state) => {
		const { pane } = makePane(state);
		for (const line of pane.render(60)) expect(visibleWidth(line)).toBe(60);
	});

	test("draws the HUD's sections from the demo roadmap", () => {
		const text = makePane().pane.render(100).map(plain).join("\n");
		expect(text).toContain("ACTIVE WORK");
		expect(text).toContain("pane-builder");
		expect(text).toContain("◆ awaiting UAT · 2 check(s)");
		expect(text).toContain("AGENTS WITHOUT A NODE");
		expect(text).toContain("failed (2026-10-26): Pane overlaps the editor");
		expect(text).toContain("1 not ready yet");
		expect(text).toContain("Send 0 decision(s) to orchestrator");
		expect(text).toContain("↑ next");
	});

	test("drops the raven mark below 48 body columns", () => {
		const narrow = makePane().pane.render(40).map(plain).join("\n");
		expect(narrow).toContain("◆ RoadRaven");
		expect(narrow).not.toContain("▟████");
	});

	test("a long pane scrolls to keep the cursor in view", () => {
		const { pane } = makePane("normal", 20);
		pane.setFocused(true);
		expect(pane.render(80)).toHaveLength(20);
		for (let i = 0; i < 30; i++) pane.handleInput(`${ESC}[B`);
		expect(pane.render(80).map(plain).join("\n")).toContain("▸");
	});

	test("the status line matches the HUD's", () => {
		expect(statusText(demoData("normal"))).toBe(
			"RR 5 active · 1 awaiting · 3 UAT",
		);
	});
});

describe("RoadRavenPane keys", () => {
	const down = `${ESC}[B`;

	// Moves the cursor to the first target whose drawn line contains `text`.
	function cursorTo(pane: RoadRavenPane, text: string) {
		for (let i = 0; i < 60; i++) {
			const line = pane
				.render(100)
				.map(plain)
				.find((l) => l.includes("▸"));
			if (line?.includes(text)) return;
			pane.handleInput(down);
		}
		throw new Error(`no target "${text}"`);
	}

	test("p and f toggle a UAT decision", () => {
		const { pane } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "stays visible while typing");
		pane.handleInput("p");
		expect(pane.data.decided["pi-uat-1"]).toBe("pass");
		pane.handleInput("f");
		expect(pane.data.decided["pi-uat-1"]).toBe("fail");
		pane.handleInput("f");
		expect(pane.data.decided["pi-uat-1"]).toBeUndefined();
	});

	test("enter on a backlog row asks before Run, esc cancels", () => {
		const { pane, actions } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "bump-version covers");
		pane.handleInput("\r");
		expect(pane.data.confirmId).toBe("pi-bump");
		expect(pane.render(100).map(plain).join("\n")).toContain(
			"Start an agent on",
		);
		pane.handleInput(ESC);
		expect(pane.data.confirmId).toBe("");
		expect(actions.unfocus).not.toHaveBeenCalled();
		pane.handleInput(ESC);
		expect(actions.unfocus).toHaveBeenCalled();
	});

	test("n marks a backlog node next", () => {
		const { pane } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "Docs, changelog");
		pane.handleInput("n");
		expect(pane.data.snap.nodes.find((n) => n.id === "pi-docs")?.priority).toBe(
			"next",
		);
	});
});
