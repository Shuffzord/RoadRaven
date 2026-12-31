// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import {
	askConfirm,
	ConfirmDialog,
} from "../../../src/mainview/browser/ConfirmDialog";

const question = {
	title: "RoadRaven",
	message: "Allow this?",
	detail: "bun run test\n\nProject: /p",
	yes: "Allow",
	no: "Don't Allow",
};

afterEach(cleanup);

async function ask() {
	render(<ConfirmDialog />);
	let answer: Promise<{ yes: boolean }> | undefined;
	await act(async () => {
		answer = askConfirm(question);
	});
	expect(screen.getByRole("dialog").textContent).toContain("bun run test");
	return { answer };
}

it("answers yes only for a click on yes, and starts on no", async () => {
	const { answer } = await ask();
	expect(document.activeElement?.textContent).toBe("Don't Allow");
	fireEvent.click(screen.getByText("Allow"));
	expect(await answer).toEqual({ yes: true });
	expect(screen.queryByRole("dialog")).toBeNull();
});

it("answers no for Escape", async () => {
	const { answer } = await ask();
	fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
	expect(await answer).toEqual({ yes: false });
});
