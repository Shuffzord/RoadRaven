/** @vitest-environment jsdom */
// "Get the app" is a File menu item of browser mode only: the desktop app's
// menu must not have it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DESKTOP_APP_URL } from "../../../../../shared/browserProtocol";

vi.mock("../../../src/mainview/hooks/useRecentFiles", () => ({
	useRecentFiles: () => [],
}));
vi.mock("../../../src/mainview/lib/focusHandoff", () => ({
	trackMenuFocus: vi.fn(),
}));
vi.mock("../../../src/mainview/hooks/useFileActions", () => ({
	newRoadmap: vi.fn(),
	openFile: vi.fn(),
	openRecent: vi.fn(),
	save: vi.fn(),
	saveAs: vi.fn(),
	closeFile: vi.fn(),
	revealInFolder: vi.fn(),
	copyPath: vi.fn(),
}));

import { appLinkFor } from "../../../src/mainview/browser/stopNotice";
import { FileMenu } from "../../../src/mainview/components/FileMenu";
import { useBrowserModeStore } from "../../../src/mainview/store/browserModeStore";

beforeAll(() => {
	HTMLElement.prototype.hasPointerCapture ??= () => false;
	HTMLElement.prototype.releasePointerCapture ??= () => undefined;
	HTMLElement.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
	cleanup();
	useBrowserModeStore.setState({ appLink: null });
	vi.restoreAllMocks();
});

function openMenu(): string[] {
	render(
		<FileMenu>
			<button type="button">File</button>
		</FileMenu>,
	);
	fireEvent.pointerDown(screen.getByRole("button", { name: "File" }), {
		button: 0,
		ctrlKey: false,
	});
	return screen.getAllByRole("menuitem").map((el) => el.textContent ?? "");
}

describe("File menu: Get the app", () => {
	it("is not in the desktop app's menu", () => {
		// The store as the desktop app has it: nobody ever sets it.
		expect(useBrowserModeStore.getState().appLink).toBeNull();
		const labels = openMenu();
		expect(labels.some((label) => label.includes("Get the app"))).toBe(false);
		expect(labels.at(-1)).toBe("Close File");
		expect(screen.getAllByRole("separator").length).toBe(3);
	});

	it("is the last item in browser mode and opens the download page in a new tab", () => {
		useBrowserModeStore.setState({ appLink: appLinkFor("linux") });
		const opened = vi.spyOn(window, "open").mockReturnValue(null);
		const labels = openMenu();
		expect(labels.at(-1)).toBe("Get the app");
		expect(screen.getAllByRole("separator").length).toBe(4);
		fireEvent.click(screen.getByRole("menuitem", { name: "Get the app" }));
		expect(opened).toHaveBeenCalledWith(
			DESKTOP_APP_URL,
			"_blank",
			"noopener,noreferrer",
		);
	});

	it("is not there in browser mode on macOS", () => {
		useBrowserModeStore.setState({ appLink: appLinkFor("darwin") });
		expect(openMenu().some((label) => label.includes("Get the app"))).toBe(
			false,
		);
	});
});
