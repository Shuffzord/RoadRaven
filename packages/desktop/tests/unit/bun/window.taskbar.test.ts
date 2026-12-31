import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
	packaged: true,
	steps: [] as string[],
	options: {} as Record<string, unknown>,
	configure: vi.fn(),
	error: vi.fn(),
}));

vi.mock("electrobun/bun", () => ({
	BrowserView: {},
	BuildConfig: { getSync: () => ({ isPackaged: fake.packaged }) },
	BrowserWindow: class {
		ptr = 123;
		constructor(options: Record<string, unknown>) {
			fake.options = options;
			fake.steps.push("create");
		}
		show() {
			fake.steps.push("show");
		}
		showInactive() {
			fake.steps.push("showInactive");
		}
		close() {
			fake.steps.push("close");
		}
	},
}));
vi.mock("../../../src/bun/platform/windowsTaskbar", () => ({
	configureWindowsTaskbar: fake.configure,
}));
vi.mock("@logtape/logtape", () => ({
	getLogger: () => ({ error: fake.error }),
}));

import {
	closeMainWindow,
	createMainWindow,
} from "../../../src/bun/platform/window";

beforeEach(() => {
	vi.stubGlobal("process", { ...process, platform: "win32" });
	fake.packaged = true;
	fake.steps = [];
	vi.resetAllMocks();
	fake.configure.mockImplementation(() => {
		fake.steps.push("identity");
		return () => fake.steps.push("clear");
	});
});
afterEach(() => vi.unstubAllGlobals());

describe("main window taskbar integration", () => {
	it("sets the Windows identity before showing a packaged window", () => {
		createMainWindow({ title: "RoadRaven" });
		expect(fake.options.hidden).toBe(true);
		expect(fake.configure).toHaveBeenCalledWith(123);
		expect(fake.steps).toEqual(["create", "identity", "show"]);
	});

	it("clears shell resources before an approved close", () => {
		const window = createMainWindow({});
		closeMainWindow(window);
		expect(fake.steps).toEqual([
			"create",
			"identity",
			"show",
			"clear",
			"close",
		]);
	});

	it("preserves hidden and inactive window options", () => {
		createMainWindow({ hidden: true });
		expect(fake.steps).toEqual(["create", "identity"]);
		fake.steps = [];
		createMainWindow({ activate: false });
		expect(fake.steps).toEqual(["create", "identity", "showInactive"]);
	});

	it("logs native failures and still shows the application", () => {
		const error = new Error("native failure");
		fake.configure.mockImplementation(() => {
			throw error;
		});
		createMainWindow({});
		expect(fake.error).toHaveBeenCalledWith(expect.any(String), { error });
		expect(fake.steps).toEqual(["create", "show"]);
	});

	it.each([
		"darwin",
		"linux",
	])("does not load Windows shell APIs on %s", (platform) => {
		vi.stubGlobal("process", { ...process, platform });
		createMainWindow({ title: "RoadRaven" });
		expect(fake.options).toEqual({ title: "RoadRaven" });
		expect(fake.configure).not.toHaveBeenCalled();
	});

	it("leaves development windows alone", () => {
		fake.packaged = false;
		createMainWindow({ title: "RoadRaven" });
		expect(fake.options).toEqual({ title: "RoadRaven" });
		expect(fake.configure).not.toHaveBeenCalled();
	});
});
