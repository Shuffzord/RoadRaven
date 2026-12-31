// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RoadmapRPCType } from "../../../../../shared/types";

type Requests = {
	[K in keyof RoadmapRPCType["bun"]["requests"]]: (
		params: RoadmapRPCType["bun"]["requests"][K]["params"],
	) => Promise<RoadmapRPCType["bun"]["requests"][K]["response"]>;
};
const { request } = vi.hoisted(() => {
	const question = (id: string, command: string) => ({
		id,
		message: "Allow this?",
		commands: [command],
		folder: "/p",
		note: "It runs.",
	});
	return {
		request: {
			askApproval: vi.fn<Requests["askApproval"]>(async () => [
				question("one", "bun run test"),
				question("two", "bun run lint"),
			]),
			allowChecks: vi.fn<Requests["allowChecks"]>(async () => ({ ok: true })),
			getCheckStates: vi.fn<Requests["getCheckStates"]>(async () => []),
		},
	};
});
vi.mock("../../../src/mainview/rpc", () => ({
	electroview: { rpc: { request } },
}));

import { ApprovalDialog } from "../../../src/mainview/components/ApprovalDialog";
import { approveChecks } from "../../../src/mainview/lib/checks";
import {
	CHECK_DENY_LABEL,
	CHECK_YES_LABEL,
} from "../../../src/mainview/lib/domContract";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";

const shown = () => screen.queryByRole("dialog")?.textContent;

beforeEach(async () => {
	vi.clearAllMocks();
	useProofStore.setState({ asking: null });
	useRoadmapStore.getState().loadSchema(
		{
			version: "1.0",
			title: "Plan",
			nodes: [
				{
					id: "a",
					title: "A",
					status: "not-started",
					check: { run: ["bun", "run", "test"] },
				},
			],
		},
		"/p/plan.json",
	);
	render(<ApprovalDialog />);
	await act(async () => void approveChecks(["a"]));
});
afterEach(cleanup);

it("asks each question in turn and starts on no", async () => {
	expect(shown()).toContain("bun run test");
	expect(shown()).not.toContain("bun run lint");
	expect(document.activeElement?.textContent).toBe(CHECK_DENY_LABEL);
	fireEvent.click(screen.getByText(CHECK_YES_LABEL));
	await waitFor(() => expect(shown()).toContain("bun run lint"));
	expect(request.allowChecks.mock.calls).toEqual([[{ id: "one" }]]);
	fireEvent.click(screen.getByText(CHECK_YES_LABEL));
	await waitFor(() => expect(shown()).toBeUndefined());
	expect(request.allowChecks).toHaveBeenLastCalledWith({ id: "two" });
});

it("takes Escape for a no, and stops asking", async () => {
	fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
	await waitFor(() => expect(request.getCheckStates).toHaveBeenCalled());
	expect(shown()).toBeUndefined();
	expect(request.allowChecks).not.toHaveBeenCalled();
});

it("does not swap the question under a click", async () => {
	const { asking } = useProofStore.getState();
	await act(async () => void approveChecks(["a"]));
	expect(useProofStore.getState().asking).toBe(asking);
});
