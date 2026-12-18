/**
 * The roadmap the pane is drawn from, and the `claude plugin test` file that
 * draws it: the mod's own hooks run on a staged snapshot, and the test fails
 * on purpose with the drawn trees as JSON, which pane.ts reads back.
 */

/** Storefront 3.1 as the pane sees it: two owned tasks, one blocked, UAT in three states, a backlog. */
export const PANE_ROADMAP = {
	revision: 7,
	filePath: "/work/storefront/storefront-3.1.json",
	schema: {
		nodes: [
			{
				id: "root",
				title: "Storefront 3.1",
				status: "in-progress",
				children: [
					{
						id: "n1",
						title: "Express checkout button",
						status: "in-progress",
						type: "task",
					},
					{
						id: "n2",
						title: "Order history export",
						status: "in-progress",
						type: "task",
					},
					{
						id: "b1",
						title: "Gift card redemption",
						status: "blocked",
						type: "task",
						notes: "Needs the payment provider's sandbox keys.",
					},
					{
						id: "u1",
						title: "Saved cards survive a sign-out",
						status: "in-progress",
						type: "uat",
						notes:
							"Sign in, save a card, sign out and back in: the card is still listed.",
					},
					{
						id: "u2",
						title: "Express checkout on a phone",
						status: "in-progress",
						type: "uat",
						notes: "Open the cart on a phone and pay with the express button.",
					},
					{
						id: "u3",
						title: "Order export opens in a spreadsheet",
						status: "blocked",
						type: "uat",
						notes:
							"Export the last 90 days and open the file.\n\n**UAT failed** (2026-12-17): the date column is empty",
					},
					{
						id: "u4",
						title: "Address autocomplete suggests streets",
						status: "not-started",
						type: "uat",
					},
					{
						id: "t1",
						title: "Voice search",
						status: "not-started",
						type: "task",
					},
					{
						id: "t2",
						title: "Guest to account upgrade",
						status: "not-started",
						type: "task",
					},
				],
			},
		],
	},
};

/** The agents a previous session left attributed to n1 and n2, as the mod stores them. */
export const PANE_AGENTS = [
	{
		id: "a1",
		node: "n1",
		label: "checkout-worker",
		model: "claude-sonnet-5-5",
		effort: "medium",
		minutesAgo: 7,
	},
	{
		id: "a2",
		node: "n2",
		label: "export-worker",
		model: "claude-haiku-5-5",
		effort: "low",
		minutesAgo: 3,
	},
];

/** The pane body's width in cells, as Claude Code hands it to the mod. */
export const PANE_COLUMNS = 78;

/** Marks the failure message that carries the drawn trees. */
export const DUMP_MARKER = "PANE-DUMP";

/** The test file's source: answers getRoadmap/findNodes/getNode from PANE_ROADMAP, opens the pane, expands the backlog. */
export function dumpTestSource(): string {
	return `import { expect, test } from "claude-code/testing";

type N = { id: string; status?: string; type?: string; notes?: string; children?: N[] };
const roadmap = ${JSON.stringify(PANE_ROADMAP)};
const agents = ${JSON.stringify(PANE_AGENTS)};
const walk = (list: N[]): N[] => list.flatMap((n) => [n, ...walk(n.children ?? [])]);
const strip = ({ notes: _, children, ...rest }: N): N =>
	children ? { ...rest, children: children.map(strip) } : rest;
const ANSWERS: Record<string, (args: Record<string, unknown>) => unknown> = {
	getRoadmap: (a) =>
		a.omitNotes ? { ...roadmap, schema: { nodes: roadmap.schema.nodes.map(strip) } } : roadmap,
	findNodes: (a) => ({
		nodes: walk(roadmap.schema.nodes)
			.filter((n) => n.type === a.type && (a.status === undefined || n.status === a.status))
			.map((node) => ({ node, parentId: null })),
	}),
	getNode: (a) => ({ node: walk(roadmap.schema.nodes).find((n) => n.id === a.nodeId) }),
};
type El = { type?: string; props?: { key?: string }; children?: unknown[] };
const clientKeys = (el: El): string[] => [
	...(el.type === "Client" && el.props?.key ? [el.props.key] : []),
	...(el.children ?? []).flatMap((c) => (typeof c === "object" && c ? clientKeys(c as El) : [])),
];

test("dump", async ($, on) => {
	const now = Date.now();
	const saved = {
		agents: Object.fromEntries(agents.map((a) => [a.id, {
			id: a.id, label: a.label, type: "general-purpose", model: a.model,
			effort: a.effort, startedAt: now - a.minutesAgo * 60000, isDone: false,
		}])),
		owners: Object.fromEntries(agents.map((a) => [a.node, a.id])),
		seenUat: [],
	};
	const stored: Record<string, unknown> = { ["attribution:" + roadmap.filePath]: saved };
	on("mcp.call", (_$, e) => ({
		value: { content: [{ type: "text", text: JSON.stringify(ANSWERS[e.tool]?.(e.args) ?? { ok: true }) }], isError: false },
	}));
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("ui.status", () => ({ value: undefined }));
	on("ui.toast", () => ({ value: undefined }));
	on("store.get", (_$, e) => ({ value: stored[e.key] }));
	on("store.set", (_$, e) => {
		stored[e.key] = e.value;
		return { value: undefined };
	});
	await $.command.run({ command: "roadraven", args: "" } as never);
	const ui = await $.ui.mount({
		plugin: "roadraven-hud", surface: "terminal", component: "Pane", requestId: "roadraven",
		props: { title: "RoadRaven", isFocused: true, bodyColumns: ${PANE_COLUMNS} } as never,
	});
	await ui.press({ key: "backlog-toggle" });
	const pane = (await ui.drawn()) as El;
	const clients: Record<string, unknown> = {};
	for (const key of clientKeys(pane)) clients[key] = await ui.drawn({ in: key } as never);
	expect(JSON.stringify({ pane, clients })).toBe("${DUMP_MARKER}");
});
`;
}
