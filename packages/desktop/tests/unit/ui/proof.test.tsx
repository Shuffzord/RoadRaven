/** @vitest-environment jsdom */
// Node checks in the window (docs/node-proof.md): the card's proof line, the
// status bar's pill, the side panel's Check section and the dialog that asks
// before a node without proof is marked done.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkOf } from "../../../../../packages/core/src/check";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import type {
	CheckRequest,
	CheckRpc,
	CheckState,
	CheckStateName,
} from "../../../../../shared/checks";

type Requests = {
	[K in keyof CheckRpc]: (
		params: CheckRpc[K]["params"],
	) => Promise<CheckRpc[K]["response"]>;
};
const { request, states } = vi.hoisted(() => {
	/** What the mocked main process says about each node. */
	const states: Record<string, Omit<CheckState, "nodeId">> = {};
	const answer = async ({ targets }: CheckRequest): Promise<CheckState[]> =>
		targets.map(({ nodeId }) => ({
			nodeId,
			...(states[nodeId] ?? { state: "not-run" }),
		}));
	return {
		states,
		request: {
			getCheckStates: vi.fn<Requests["getCheckStates"]>(answer),
			runChecks: vi.fn<Requests["runChecks"]>(answer),
			askApproval: vi.fn<Requests["askApproval"]>(async () => []),
			acceptUnproven: vi.fn<Requests["acceptUnproven"]>(async () => ({
				ok: true,
			})),
			pickCheckFolder: vi.fn<Requests["pickCheckFolder"]>(async () => ({
				folder: "/p",
			})),
			currentCommit: vi.fn<Requests["currentCommit"]>(async () => ({
				commit: "c".repeat(40),
			})),
		},
	};
});
vi.mock("../../../src/mainview/rpc", () => ({
	electroview: { rpc: { request } },
}));

import { CheckSection } from "../../../src/mainview/components/CheckSection";
import { NodeProofBadge } from "../../../src/mainview/components/NodeProofBadge";
import { ProofPill } from "../../../src/mainview/components/ProofPill";
import { UnprovenDialog } from "../../../src/mainview/components/UnprovenDialog";
import {
	CHECK_ALLOW_LABEL,
	CHECK_PICK_FOLDER_LABEL,
	CHECK_REMOVE_LABEL,
	CHECK_RUN_LABEL,
	CHECK_SAVE_LABEL,
	CHECK_SECTION_LABEL,
	DONE_ANYWAY_LABEL,
	NODE_PROOF_ATTR,
} from "../../../src/mainview/lib/domContract";
import { changeStatus } from "../../../src/mainview/lib/proofGate";
import { useProofStore } from "../../../src/mainview/store/proofStore";
import { useRoadmapStore } from "../../../src/mainview/store/roadmapStore";
import { resetStore } from "../../helpers/resetStore";

const PATH = "/tmp/proof.json";
const RUN = { run: ["bun", "run", "test"] };

const node = (id = "n1") =>
	useRoadmapStore.getState().nodeIndex.get(id) as RoadmapNode;

function seed(extra: Partial<RoadmapNode> = {}): void {
	useRoadmapStore.getState().loadSchema(
		{
			version: "1.0",
			title: "Proof",
			nodes: [{ id: "n1", title: "Node", status: "in-progress", ...extra }],
		},
		PATH,
	);
}

/** Put a state in the store, as the main process would keep answering it. */
function show(state: CheckStateName, about: Partial<CheckState> = {}): void {
	states.n1 = { state, ...about };
	setStates([{ nodeId: "n1", state, ...about }]);
}

function setStates(list: CheckState[]) {
	useProofStore.setState({
		states: Object.fromEntries(list.map((s) => [s.nodeId, s])),
	});
}

const button = (name: string) =>
	screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const buttons = () =>
	screen.queryAllByRole("button").map((b) => b.textContent ?? "");

beforeEach(() => {
	resetStore();
	useProofStore.setState({ states: {}, pending: null });
});

afterEach(() => {
	document.body.innerHTML = "";
	resetStore();
	for (const id of Object.keys(states)) delete states[id];
	vi.clearAllMocks();
});

describe("NodeProofBadge", () => {
	const badge = () =>
		render(<NodeProofBadge nodeId="n1" />).container.querySelector(
			`[${NODE_PROOF_ATTR}]`,
		);

	it("renders nothing without a state", () => {
		seed();
		expect(badge()).toBeNull();
	});

	it("carries the state, its line and the reason", () => {
		seed({ check: RUN });
		show("failed", { reason: "exit code 1" });
		const line = badge();
		expect(line?.getAttribute(NODE_PROOF_ATTR)).toBe("failed");
		expect(line?.textContent).toBe("✕ Check failed");
		expect(line?.getAttribute("title")).toBe("exit code 1");
	});

	it("says that protected tests were corrected, also on proven work", () => {
		const corrections = [
			{
				commit: "c".repeat(40),
				files: ["a.test.ts"],
				reason: "It read 5 as 6.",
			},
		];
		const check = { ...RUN, corrections };
		seed({ check, status: "completed" });
		show("passed", { commit: "d".repeat(40) });
		expect(badge()?.textContent).toBe(
			"✓ Proven at dddddddTests corrected by an agent",
		);
		cleanup();
		const { container } = render(
			<CheckSection node={node()} isEditing={false} />,
		);
		expect(container.textContent).toContain("at ccccccc");
		expect(container.textContent).toContain("It read 5 as 6.");
		expect(container.textContent).toContain("a.test.ts");
	});

	it("warns on a done node", () => {
		seed({ check: RUN, status: "completed" });
		show("not-run");
		expect(badge()?.textContent).toBe("⚠ Done without proof");
	});
});

describe("a done node nothing checked", () => {
	it("says so on its card, and not on others", () => {
		seed({ status: "completed" });
		useProofStore.setState({ bareDone: { n1: "unchecked" } });
		render(<NodeProofBadge nodeId="n1" />);
		expect(screen.getByText("Done, not checked")).toBeTruthy();
		cleanup();
		render(<NodeProofBadge nodeId="other" />);
		expect(screen.queryByText("Done, not checked")).toBeNull();
	});
});

describe("ProofPill", () => {
	it("is absent while no check waits for you", () => {
		seed({ check: RUN });
		show("failed");
		render(<ProofPill />);
		expect(buttons()).toEqual([]);
	});

	it("counts the waiting checks and asks for all of them", async () => {
		seed({
			check: RUN,
			children: [
				{ id: "n2", title: "B", status: "not-started", check: RUN },
				{ id: "n3", title: "C", status: "not-started", check: RUN },
			],
		});
		setStates([
			{ nodeId: "n1", state: "needs-approval" },
			{ nodeId: "n2", state: "needs-approval" },
			{ nodeId: "n3", state: "passed" },
		]);
		render(<ProofPill />);
		click("2 checks need your OK");
		await waitFor(() => expect(request.askApproval).toHaveBeenCalledOnce());
		const [{ filePath, targets }] = request.askApproval.mock.calls[0];
		expect(filePath).toBe(PATH);
		expect(targets.map((t) => t.nodeId)).toEqual(["n1", "n2"]);
	});
});

describe("CheckSection, reading", () => {
	const view = () => render(<CheckSection node={node()} isEditing={false} />);
	const section = () =>
		screen.getByRole("region", { name: CHECK_SECTION_LABEL });

	it("says so when there is no check", () => {
		seed();
		view();
		expect(section().textContent).toContain("No check");
		expect(buttons()).toEqual([]);
	});

	it("lists every condition", () => {
		seed({
			check: {
				run: ["bun", "a b"],
				cwd: "pkg",
				files: { changed: ["src/**"], unchanged: ["t/**", "u"] },
				landedOn: "origin/main",
				pr: "checks-passed",
			},
		});
		view();
		const lines = [...section().querySelectorAll("code")];
		expect(lines.map((l) => l.textContent)).toEqual([
			'bun "a b"   (in pkg)',
			"src/**",
			"t/**, u",
			"origin/main",
			"checks passed",
		]);
		expect(section().textContent).toContain("Must not changet/**, u");
	});

	it("shows a failure's reason, output and tries", () => {
		seed({ check: RUN });
		show("failed", { reason: "exit code 1", output: "1 failed", tries: 3 });
		view();
		expect(screen.getByRole("status").textContent).toBe(
			"✕ Check failed, on try 3",
		);
		expect(section().textContent).toContain("exit code 1");
		expect(section().querySelector("pre")?.textContent).toBe("1 failed");
	});

	it.each<[CheckStateName, string[]]>([
		["passed", []],
		["accepted", []],
		["stale", [CHECK_RUN_LABEL]],
		["failed", [CHECK_RUN_LABEL]],
		["not-run", [CHECK_RUN_LABEL]],
		["running", [CHECK_RUN_LABEL]],
		["needs-approval", [CHECK_ALLOW_LABEL]],
		["unavailable", []],
	])("%s offers %j", (state, offered) => {
		seed({ check: RUN });
		show(state);
		view();
		expect(buttons()).toEqual(offered);
	});

	it("cannot be run while it runs", () => {
		seed({ check: RUN });
		show("running");
		view();
		expect(button(CHECK_RUN_LABEL).disabled).toBe(true);
	});

	it("Run check runs a failed one again and shows the new state", async () => {
		seed({ check: RUN });
		show("failed");
		view();
		states.n1 = { state: "passed", commit: "abcdef0123" };
		click(CHECK_RUN_LABEL);
		await screen.findByText("✓ Check passed at abcdef0");
		expect(request.runChecks).toHaveBeenCalledWith(
			expect.objectContaining({ again: true, waitMs: 0 }),
		);
	});

	it("Allow asks for this node's check only", async () => {
		seed({ check: RUN });
		show("needs-approval");
		view();
		click(CHECK_ALLOW_LABEL);
		await waitFor(() =>
			expect(request.askApproval).toHaveBeenCalledWith({
				filePath: PATH,
				targets: [expect.objectContaining({ nodeId: "n1", check: RUN })],
			}),
		);
	});

	it("Choose project folder opens the picker for this roadmap", async () => {
		seed({ check: RUN });
		show("unavailable", { needsFolder: true });
		view();
		click(CHECK_PICK_FOLDER_LABEL);
		await waitFor(() =>
			expect(request.pickCheckFolder).toHaveBeenCalledWith({ filePath: PATH }),
		);
	});
});

describe("CheckSection, editing", () => {
	const edit = () => render(<CheckSection node={node()} isEditing />);
	const type = (label: string, value: string) =>
		fireEvent.change(screen.getByLabelText(label), { target: { value } });

	it("saves the fields as a check", async () => {
		seed({ status: "not-started" });
		edit();
		type("Command", "bun run test");
		type("Files that must change", "src/**");
		click(CHECK_SAVE_LABEL);
		await waitFor(() =>
			expect(node().check).toEqual({ ...RUN, files: { changed: ["src/**"] } }),
		);
		// An open node's work has not started, so there is no commit to note.
		expect(request.currentCommit).not.toHaveBeenCalled();
	});

	it("notes the commit of the node's branch when work has started", async () => {
		seed({ git: { branch: "feat/x" } });
		edit();
		type("Files that must change", "src/**");
		click(CHECK_SAVE_LABEL);
		await waitFor(() => expect(checkOf(node())?.base).toBe("c".repeat(40)));
		expect(request.currentCommit).toHaveBeenCalledWith({
			filePath: PATH,
			branch: "feat/x",
		});
	});

	it("keeps the noted commit and the timeout, which have no field", async () => {
		const base = "a".repeat(40);
		seed({
			check: { files: { changed: ["src/**"] }, timeoutSec: 30, base },
		});
		edit();
		type("Files that must change", "lib/**");
		click(CHECK_SAVE_LABEL);
		await waitFor(() =>
			expect(node().check).toEqual({
				files: { changed: ["lib/**"] },
				timeoutSec: 30,
				base,
				locked: true,
			}),
		);
	});

	it("shows what is wrong and writes nothing", () => {
		seed({ check: RUN });
		edit();
		type("Command", "a && b");
		click(CHECK_SAVE_LABEL);
		expect(screen.getByRole("alert").textContent).toContain("without a shell");
		expect(node().check).toEqual(RUN);
	});

	it("removes the check and empties the fields", async () => {
		seed({ check: RUN });
		edit();
		click(CHECK_REMOVE_LABEL);
		await waitFor(() => expect(node().check).toBeUndefined());
		expect(screen.getByLabelText<HTMLInputElement>("Command").value).toBe("");
	});

	it("has nothing to remove on a node without a check", () => {
		seed();
		edit();
		expect(button(CHECK_REMOVE_LABEL).disabled).toBe(true);
	});
});

describe("UnprovenDialog", () => {
	/** Move a node to done, which the gate stops. */
	async function ask(nodeId = "n1"): Promise<void> {
		render(<UnprovenDialog />);
		await act(() => changeStatus(nodeId, "completed"));
		await screen.findByRole("dialog");
	}

	it("stays away when the check has passed", async () => {
		seed({ check: RUN });
		states.n1 = { state: "passed" };
		render(<UnprovenDialog />);
		await act(() => changeStatus("n1", "completed"));
		expect(node().status).toBe("completed");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("names the check that has not passed; the node waits", async () => {
		seed({ check: RUN });
		states.n1 = { state: "failed", reason: "exit code 1" };
		await ask();
		expect(screen.getByRole("listitem").textContent).toBe(
			"Node: ✕ Check failed (exit code 1)",
		);
		expect(node().status).toBe("in-progress");
	});

	it("Cancel leaves the node as it was", async () => {
		seed({ check: RUN });
		await ask();
		click("Cancel");
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(node().status).toBe("in-progress");
	});

	it("Mark done anyway records your word and sets the status", async () => {
		seed({ check: RUN });
		await ask();
		expect(screen.getByRole("dialog").textContent).toContain("Accepted by you");
		click(DONE_ANYWAY_LABEL);
		await waitFor(() => expect(node().status).toBe("completed"));
		expect(request.acceptUnproven).toHaveBeenCalledOnce();
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("your word on a child does not settle its parent's check", async () => {
		seed({
			check: RUN,
			children: [{ id: "n2", title: "Child", status: "in-progress" }],
		});
		await ask("n2");
		expect(screen.getByRole("listitem").textContent).toContain("Node: ");
		expect(screen.getByRole("dialog").textContent).toContain(
			"Done without proof",
		);
		click(DONE_ANYWAY_LABEL);
		await waitFor(() => expect(node("n2").status).toBe("completed"));
		expect(request.acceptUnproven).not.toHaveBeenCalled();
	});

	it("Run check sets the node done when the check passes", async () => {
		seed({ check: RUN });
		await ask();
		states.n1 = { state: "passed" };
		click(CHECK_RUN_LABEL);
		await waitFor(() => expect(node().status).toBe("completed"));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(request.acceptUnproven).not.toHaveBeenCalled();
	});

	it("offers no Run check when nothing can run", async () => {
		seed({ check: RUN });
		states.n1 = { state: "unavailable" };
		await ask();
		expect(screen.getByRole("dialog").textContent).toContain("cannot run");
		expect(screen.queryByText(CHECK_RUN_LABEL)).toBeNull();
	});

	it("Run check asks again when the check fails", async () => {
		seed({ check: RUN });
		await ask();
		states.n1 = { state: "failed" };
		click(CHECK_RUN_LABEL);
		await screen.findByText(/Check failed/);
		expect(node().status).toBe("in-progress");
	});
});
