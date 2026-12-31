// Browser mode: the question held open while the user chooses between the
// tab's unsent edits and the host's other document.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import { createReplaceQuestion } from "../../../src/mainview/browser/replaceQuestion";
import { useReplaceStore } from "../../../src/mainview/browser/replaceStore";
import { createStoreWatch } from "../../../src/mainview/browser/storeWatch";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

function hostState(revision: number, filePath: string | null): DocSnapshot {
	return {
		docKey: filePath ?? "none",
		revision,
		schema: filePath ? { version: "1.0", title: "Other", nodes: [] } : null,
		filePath,
		isUntitled: false,
		unsaved: false,
		linkedFiles: [],
		liveEventMeta: {},
	};
}

const pending = () => useReplaceStore.getState().pending;
const paused = () => useRoadmapStore.getState().autosavePaused;

beforeEach(() => {
	resetStore();
	useReplaceStore.setState({ pending: null });
	useRoadmapStore.setState({ filePath: "/work/plan.json" });
});

afterEach(() => {
	useReplaceStore.setState({ pending: null });
	resetStore();
});

describe("replace question", () => {
	it("holds the host's state, raises the dialog and pauses autosave", () => {
		const question = createReplaceQuestion(createStoreWatch(), vi.fn());
		expect(question.held()).toBeNull();
		const snapshot = hostState(4, "/work/other.json");
		question.ask(snapshot);
		expect(question.held()).toBe(snapshot);
		expect(pending()).toMatchObject({
			hostFile: "/work/other.json",
			hostHasDocument: true,
			mineFile: "/work/plan.json",
			busy: false,
			error: null,
		});
		expect(paused()).toBe(true);
	});

	it("hands the answer over with the newest state it was asked about", () => {
		const onAnswer = vi.fn();
		const question = createReplaceQuestion(createStoreWatch(), onAnswer);
		question.ask(hostState(4, "/work/other.json"));
		const newest = hostState(5, null);
		question.ask(newest);
		expect(pending()).toMatchObject({ hostFile: null, hostHasDocument: false });
		pending()?.resolve("host");
		expect(onAnswer).toHaveBeenCalledWith("host", newest);
	});

	it('keeps a failed "Keep mine" on the open dialog when asked again', () => {
		const question = createReplaceQuestion(createStoreWatch(), vi.fn());
		question.ask(hostState(4, "/work/other.json"));
		question.busy();
		expect(pending()).toMatchObject({ busy: true, error: null });
		question.failed("could not open");
		question.ask(hostState(5, "/work/other.json"));
		expect(pending()).toMatchObject({ busy: false, error: "could not open" });
	});

	it("closes the dialog, resumes autosave and ignores a late answer", () => {
		const onAnswer = vi.fn();
		const question = createReplaceQuestion(createStoreWatch(), onAnswer);
		question.ask(hostState(4, "/work/other.json"));
		const late = pending()?.resolve;
		question.stop();
		expect(question.held()).toBeNull();
		expect(pending()).toBeNull();
		expect(paused()).toBe(false);
		late?.("mine");
		expect(onAnswer).not.toHaveBeenCalled();
	});
});
