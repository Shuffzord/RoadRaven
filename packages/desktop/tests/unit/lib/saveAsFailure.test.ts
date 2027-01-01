import { beforeEach, describe, expect, it } from "vitest";
import { reportFailedSaveAs } from "../../../src/mainview/lib/saveAsFailure";
import { useToastStore } from "../../../src/mainview/store/toastStore";

describe("reportFailedSaveAs", () => {
	beforeEach(() => useToastStore.setState({ toasts: [] }));

	it("names the file that could not be written", () => {
		reportFailedSaveAs({ filePath: null, failedPath: "/locked/plan.json" });
		expect(useToastStore.getState().toasts).toMatchObject([
			{
				type: "file_error",
				detail: expect.stringContaining("/locked/plan.json"),
			},
		]);
	});

	it("says nothing after a cancel or a save", () => {
		reportFailedSaveAs({ filePath: null });
		reportFailedSaveAs({ filePath: "/home/plan.json" });
		expect(useToastStore.getState().toasts).toEqual([]);
	});
});
