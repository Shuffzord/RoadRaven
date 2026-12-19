import { describe, expect, it } from "vitest";
import { isKnownStatus } from "../../../../core/src/statusCategory";
import {
	DUMP_MARKER,
	dumpTestSource,
	PANE_AGENTS,
	PANE_ROADMAP,
} from "../../../scripts/screenshots/pane/dumpTest";
import {
	drawElement,
	type PaneDump,
	parsePaneDump,
	terminalPage,
} from "../../../scripts/screenshots/pane/terminal";

type N = { id: string; status: string; type?: string; children?: N[] };
const walk = (nodes: readonly N[]): N[] =>
	nodes.flatMap((n) => [n, ...walk(n.children ?? [])]);
const nodes = walk(PANE_ROADMAP.schema.nodes);

describe("pane snapshot", () => {
	it("uses only built-in statuses and gives the pane every section", () => {
		for (const n of nodes) expect(isKnownStatus({}, n.status), n.id).toBe(true);
		const uat = nodes.filter((n) => n.type === "uat").map((n) => n.status);
		expect(new Set(uat)).toEqual(
			new Set(["in-progress", "blocked", "not-started"]),
		);
		expect(
			nodes.some((n) => n.type === "task" && n.status === "not-started"),
		).toBe(true);
		expect(nodes.some((n) => n.type === "task" && n.status === "blocked")).toBe(
			true,
		);
	});

	it("attributes each agent to an in-progress node", () => {
		for (const a of PANE_AGENTS) {
			expect(nodes.find((n) => n.id === a.node)?.status, a.id).toBe(
				"in-progress",
			);
		}
	});

	it("the test source embeds the snapshot and fails with the marker", () => {
		const src = dumpTestSource();
		expect(src).toContain(JSON.stringify(PANE_ROADMAP));
		expect(src).toContain(`toBe("${DUMP_MARKER}")`);
	});
});

const dump: PaneDump = {
	pane: {
		type: "Box",
		props: {
			flexDirection: "column",
			borderStyle: "round",
			borderColor: "#6b4a24",
			paddingX: 1,
		},
		children: [
			{
				type: "Text",
				props: { wrap: "truncate-end" },
				children: [
					{
						type: "Text",
						props: { color: "#ffa83d", bold: true },
						children: ["RoadRaven <3"],
					},
				],
			},
			{
				type: "Button",
				props: { key: "pass-u1", label: " ✓ Pass ", plain: true },
				children: [
					{ type: "Text", props: { color: "#a8c775" }, children: [" ✓ Pass "] },
				],
			},
			{
				type: "Button",
				props: { key: "uat-submit", label: "Send", variant: "primary" },
			},
			{ type: "Input", props: { placeholder: "Note" } },
			{ type: "Client", props: { key: "bar-root" } },
			{ type: "Markdown", props: {} },
		],
	},
	clients: { "bar-root": { type: "Text", children: ["0/9"] } },
};

describe("terminal rendering", () => {
	it("parses the drawn trees back out of the failing test's message", () => {
		const output = `(fail) dump\n  Expected: "${DUMP_MARKER}"\n  Received: ${JSON.stringify(JSON.stringify(dump))}\n 1 fail`;
		expect(parsePaneDump(output)).toEqual(dump);
	});

	it("throws, quoting the output, when no dump is there", () => {
		expect(() => parsePaneDump("error: claude not found")).toThrow(
			/claude not found/,
		);
	});

	it("draws boxes, texts, buttons, inputs and clients, escaping text and skipping unknown elements", () => {
		const html = drawElement(dump.pane, dump.clients);
		expect(html).toContain("border:1px solid #6b4a24");
		expect(html).toContain("RoadRaven &lt;3");
		expect(html).toContain("text-overflow:ellipsis");
		expect(html).toContain(" ✓ Pass ");
		expect(html).toContain("[ Send ]");
		expect(html).toContain(">Note<");
		expect(html).toContain("0/9");
		expect(html).not.toContain("Markdown");
	});

	it("a plain Button without children draws its label; a Client with no drawing draws nothing", () => {
		expect(
			drawElement(
				{ type: "Button", props: { label: "[hide]", plain: true } },
				{},
			),
		).toContain("[hide]");
		expect(drawElement({ type: "Client", props: { key: "gone" } }, {})).toBe(
			"",
		);
	});

	it("puts the chat beside the pane at the pane's width", () => {
		const page = terminalPage(dump, [{ glyph: ">", text: "hi" }], 78);
		expect(page).toContain("width:82ch");
		expect(page).toContain("&gt; hi");
	});
});
