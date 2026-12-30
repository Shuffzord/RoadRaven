/** @vitest-environment jsdom */
// Browser mode: the question shown when the host's document would replace
// edits this tab never got to send.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReplaceDialog } from "../../../src/mainview/browser/ReplaceDialog";
import {
	type PendingReplace,
	useReplaceStore,
} from "../../../src/mainview/browser/replaceStore";

function ask(over: Partial<PendingReplace> = {}) {
	const resolve = vi.fn();
	act(() => {
		useReplaceStore.setState({
			pending: {
				hostFile: "/work/other.json",
				hostHasDocument: true,
				mineFile: "/work/plan.json",
				busy: false,
				error: null,
				resolve,
				...over,
			},
		});
	});
	return resolve;
}

const text = () => screen.getByRole("dialog").textContent ?? "";
const button = (name: RegExp) =>
	screen.getByRole("button", { name }) as HTMLButtonElement;

afterEach(() => {
	cleanup();
	useReplaceStore.setState({ pending: null });
});

describe("ReplaceDialog", () => {
	it("is closed while there is nothing to ask", () => {
		render(<ReplaceDialog />);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("says what the host has open and what the tab would lose", () => {
		render(<ReplaceDialog />);
		ask();
		expect(text()).toContain("RoadRaven now has other.json open.");
		expect(text()).toContain(
			"edits to plan.json that RoadRaven never received",
		);
	});

	it("words an unsaved roadmap and an empty host as what they are", () => {
		render(<ReplaceDialog />);
		ask({ hostFile: null, hostHasDocument: true, mineFile: null });
		expect(text()).toContain("RoadRaven now has another roadmap open.");
		expect(text()).toContain("edits to an unsaved roadmap");
		ask({ hostFile: null, hostHasDocument: false });
		expect(text()).toContain("RoadRaven has no roadmap open now.");
	});

	it("answers with the chosen side", () => {
		render(<ReplaceDialog />);
		const resolve = ask();
		fireEvent.click(button(/keep mine/i));
		expect(resolve).toHaveBeenLastCalledWith("mine");
		fireEvent.click(button(/use roadraven's/i));
		expect(resolve).toHaveBeenLastCalledWith("host");
	});

	it("starts on Keep mine, the choice that loses nothing", async () => {
		vi.useFakeTimers();
		render(<ReplaceDialog />);
		ask();
		await act(() => vi.advanceTimersByTimeAsync(50));
		vi.useRealTimers();
		expect(document.activeElement).toBe(button(/keep mine/i));
	});

	it("cannot be dismissed without a choice", () => {
		render(<ReplaceDialog />);
		const resolve = ask();
		act(() => {
			fireEvent.keyDown(document.activeElement ?? document.body, {
				key: "Escape",
			});
		});
		expect(screen.getByRole("dialog")).toBeTruthy();
		expect(resolve).not.toHaveBeenCalled();
	});

	it("waits while Keep mine is under way and shows why it failed", () => {
		render(<ReplaceDialog />);
		ask({ busy: true });
		expect(button(/keep mine/i).disabled).toBe(true);
		expect(button(/use roadraven's/i).disabled).toBe(true);
		ask({ error: "RoadRaven could not open plan.json again." });
		expect(screen.getByRole("alert").textContent).toBe(
			"RoadRaven could not open plan.json again.",
		);
		expect(button(/keep mine/i).disabled).toBe(false);
	});
});
