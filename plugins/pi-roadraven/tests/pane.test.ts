import type { TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { visibleWidth } from "@earendil-works/pi-tui";
import { BAR_CELLS, barGlyphs, EASE_MS } from "@roadraven/hud-core/bar";
import { MARK_TICK_MS } from "@roadraven/hud-core/mark";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ACTION, LABEL } from "../src/controls";
import { type DemoState, demoData, loadPalette } from "../src/demo";
import { lit } from "../src/paint";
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

function makePane(state: DemoState = "normal", maxRows = 200, still = true) {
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
			still,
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

const down = `${ESC}[B`;
const left = `${ESC}[D`;
const right = `${ESC}[C`;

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

describe("RoadRavenPane keys", () => {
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

	test("Run asks the host for the node's notes and draws their first line", () => {
		const { pane, actions } = makePane();
		const run = vi.fn((id: string) =>
			pane.update((d) => {
				d.runNotes = `Notes of ${id}\nsecond line`;
			}),
		);
		Object.assign(actions, { run });
		pane.setFocused(true);
		cursorTo(pane, "bump-version covers");
		pane.handleInput("\r");
		expect(run).toHaveBeenCalledWith("pi-bump");
		const text = pane.render(100).map(plain).join("\n");
		expect(text).toContain("Notes of pi-bump");
		expect(text).not.toContain("second line");
	});

	test("→ then ⏎ on a UAT item picks Fail", () => {
		const { pane } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "stays visible while typing");
		pane.handleInput(right);
		pane.handleInput("\r");
		expect(pane.data.decided["pi-uat-1"]).toBe("fail");
	});

	test("space on Pass sets pass", () => {
		const { pane } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "stays visible while typing");
		pane.handleInput(" ");
		expect(pane.data.decided["pi-uat-1"]).toBe("pass");
	});

	test("the selected control is drawn highlighted", () => {
		const { pane } = makePane();
		const P = pane.palette;
		pane.setFocused(true);
		cursorTo(pane, "stays visible while typing");
		pane.handleInput(right);
		const shown = pane.render(100).join("\n");
		expect(shown).toContain(lit(P.accent, P.onAccent, P.bg, LABEL.fail));
		expect(shown).not.toContain(lit(P.accent, P.onAccent, P.bg, LABEL.pass));
	});

	test("←/→ wrap within a target and the footer names the control", () => {
		const { pane } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "bump-version covers");
		pane.handleInput("\r");
		const footer = () => plain(pane.render(100).at(-2) ?? "");
		expect(footer()).toContain(`⏎ ${ACTION.start}`);
		pane.handleInput(left);
		expect(footer()).toContain(`⏎ ${ACTION.cancel}`);
		pane.handleInput(right);
		expect(footer()).toContain(`⏎ ${ACTION.start}`);
		pane.handleInput(right);
		expect(footer()).toContain(`⏎ ${ACTION.cancel}`);
	});

	test("⏎ on Send sends, ← to the note and ⏎ edits it", () => {
		const { pane, actions } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "Note for the orchestrator");
		pane.handleInput("\r");
		expect(actions.send).toHaveBeenCalledTimes(1);
		pane.handleInput(left);
		pane.handleInput("\r");
		expect(actions.editNote).toHaveBeenCalledTimes(1);
		expect(actions.send).toHaveBeenCalledTimes(1);
	});

	test("Run, then Start agent starts the node", () => {
		const { pane, actions } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "bump-version covers");
		pane.handleInput("\r");
		pane.render(100);
		pane.handleInput("\r");
		expect(actions.start).toHaveBeenCalledWith("pi-bump");
	});

	test("Cancel clears the Run confirm", () => {
		const { pane, actions } = makePane();
		pane.setFocused(true);
		cursorTo(pane, "bump-version covers");
		pane.handleInput("\r");
		pane.render(100);
		pane.handleInput(right);
		pane.handleInput(" ");
		expect(pane.data.confirmId).toBe("");
		expect(actions.start).not.toHaveBeenCalled();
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

const press = (x: number, y: number): TuiMouseEvent => ({
	type: "press",
	button: "left",
	x,
	y,
	screenX: x,
	screenY: y,
	width: 100,
	height: 200,
	shift: false,
	alt: false,
	ctrl: false,
});

// The row and column where `label` is drawn on the first line containing `label` at or after the
// first line containing `after`.
function spot(rows: string[], after: string, label: string) {
	const lines = rows.map(plain);
	const from = lines.findIndex((l) => l.includes(after));
	const y = lines.findIndex((l, i) => i >= from && l.includes(label));
	const line = lines[y] ?? "";
	return { x: visibleWidth(line.slice(0, line.indexOf(label))), y };
}

describe("RoadRavenPane mouse", () => {
	test("a press on a UAT item's Fail chip marks it failed", () => {
		const { pane } = makePane();
		const at = spot(pane.render(100), "stays visible while typing", LABEL.fail);
		expect(pane.handleMouse(press(at.x + 2, at.y))).toEqual({ handled: true });
		expect(pane.data.decided["pi-uat-1"]).toBe("fail");
	});

	test("a press on a backlog row's Next toggles its priority", () => {
		const { pane } = makePane();
		const at = spot(pane.render(100), "bump-version covers", LABEL.next);
		pane.handleMouse(press(at.x, at.y));
		const bump = () => pane.data.snap.nodes.find((n) => n.id === "pi-bump");
		expect(bump()?.priority).toBe("next");
		pane.render(100);
		pane.handleMouse(press(at.x, at.y));
		expect(bump()?.priority).toBeUndefined();
	});

	test("presses outside controls do nothing", () => {
		const { pane, actions } = makePane();
		const rows = pane.render(100);
		const before = JSON.stringify(pane.data);
		const at = spot(rows, "stays visible while typing", "stays visible");
		expect(pane.handleMouse(press(at.x, at.y))).toBeUndefined();
		expect(pane.handleMouse(press(0, 0))).toBeUndefined();
		const fail = spot(rows, "stays visible while typing", LABEL.fail);
		const gap = fail.x + LABEL.fail.length;
		expect(pane.handleMouse(press(gap, fail.y))).toBeUndefined();
		expect(JSON.stringify(pane.data)).toBe(before);
		for (const fn of Object.values(actions)) expect(fn).not.toHaveBeenCalled();
	});

	test("the wheel scrolls the focused body", () => {
		const { pane } = makePane("normal", 20);
		pane.setFocused(true);
		const before = pane.render(80).map(plain);
		const wheel = { ...press(5, 5), type: "wheel" as const, wheelDelta: 3 };
		expect(pane.handleMouse(wheel)).toEqual({ handled: true });
		expect(pane.render(80).map(plain)).not.toEqual(before);
	});
});

describe("RoadRavenPane bars", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	const BAR = /[█▏▎▍▌▋▊▉░]+/;
	const glyphs = (f: number) => {
		const { filled, empty } = barGlyphs(f);
		return filled + empty;
	};
	// The stub node's bar as drawn: the first bar after its title.
	const barOf = (pane: RoadRavenPane) => {
		const lines = pane.render(100).map(plain);
		const from = lines.findIndex((l) => l.includes("Pi pane stub"));
		return lines
			.slice(from)
			.find((l) => BAR.test(l))
			?.match(BAR)?.[0];
	};
	const finishOne = (pane: RoadRavenPane) =>
		pane.update((d) => {
			d.snap.nodes = d.snap.nodes.map((n) =>
				n.id === "pi-stub" ? { ...n, done: 3 } : n,
			);
		});

	test("a new done count eases from the old bar to the new one", () => {
		vi.useFakeTimers();
		const { pane } = makePane("normal", 200, false);
		expect(barOf(pane)).toBe(glyphs(2 / 4));
		finishOne(pane);
		expect(barOf(pane)).toBe(glyphs(2 / 4));
		vi.advanceTimersByTime(MARK_TICK_MS);
		const mid = barOf(pane);
		expect(mid).toHaveLength(BAR_CELLS);
		expect(mid).not.toBe(glyphs(2 / 4));
		expect(mid).not.toBe(glyphs(3 / 4));
		vi.advanceTimersByTime(EASE_MS);
		expect(barOf(pane)).toBe(glyphs(3 / 4));
	});

	test("still mode draws the new count at once", () => {
		vi.useFakeTimers();
		const { pane } = makePane();
		expect(barOf(pane)).toBe(glyphs(2 / 4));
		finishOne(pane);
		expect(barOf(pane)).toBe(glyphs(3 / 4));
	});
});
