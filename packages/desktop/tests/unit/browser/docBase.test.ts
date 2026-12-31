// Browser mode: the rules docSync reads off the host state it last knew
// (`base`). Pure, so each is checked here without a store or a socket.
import { describe, expect, it } from "vitest";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import type { DocSnapshot } from "../../../../../shared/browserProtocol";
import {
	type Base,
	baseAfterAnswer,
	baseOf,
	contentAfter,
	isOwnDocument,
	keyAfterEdit,
	NO_BASE,
	planFor,
	replacesUnsentEdits,
} from "../../../src/mainview/browser/docBase";

const FILE = "/work/plan.json";
const FREE = { asking: false, awaitingRebase: false };

function doc(title: string, ...ids: string[]): RoadmapSchema {
	return {
		version: "1.0",
		title,
		nodes: ids.map((id) => ({ id, title: id, status: "not-started" })),
	};
}

const baseAt = (docKey: string, schema: RoadmapSchema | null): Base => ({
	docKey,
	revision: 5,
	schema,
});

function snapshotOf(
	docKey: string,
	schema: RoadmapSchema | null,
	revision = 6,
): DocSnapshot {
	return {
		docKey,
		revision,
		schema,
		filePath: docKey.startsWith("/") ? docKey : null,
		isUntitled: docKey.startsWith("untitled:"),
		unsaved: false,
		linkedFiles: [],
		liveEventMeta: {},
	};
}

describe("planFor", () => {
	const host = baseAt(FILE, doc("Plan", "R"));

	it.each([
		["idle", "neither side has a document", null, null, NO_BASE],
		["resync", "the tab lost the host's document", null, null, host],
		[
			"adopt",
			"the tab made a document by itself",
			doc("Mine", "M"),
			null,
			host,
		],
		["resync", "the tab holds another file", doc("Plan", "R"), "/b.json", host],
		["idle", "both have the same content", doc("Plan", "R"), FILE, host],
		["push", "the tab has edits", doc("Edited", "R"), FILE, host],
	] as const)("%s when %s", (plan, _why, schema, filePath, base) => {
		expect(planFor({ schema, filePath }, base, FREE)).toBe(plan);
	});

	it("waits with edits while a refused edit awaits the host's snapshot", () => {
		const tab = { schema: doc("Edited", "R"), filePath: FILE };
		const waits = { asking: false, awaitingRebase: true };
		expect(planFor(tab, host, waits)).toBe("wait");
		// Without edits there is nothing to wait with.
		expect(planFor({ ...tab, schema: doc("Plan", "R") }, host, waits)).toBe(
			"idle",
		);
	});

	it("waits for the user's answer before anything else", () => {
		const waits = { asking: true, awaitingRebase: false };
		expect(planFor({ schema: null, filePath: null }, host, waits)).toBe("wait");
	});
});

describe("a snapshot against unsent edits", () => {
	const host = baseAt(FILE, doc("Plan", "R"));
	const editedTab = { schema: doc("Edited", "R"), filePath: FILE };

	it("replaces them when it is another document, or none", () => {
		const other = snapshotOf("/work/other.json", doc("Other", "X"));
		expect(replacesUnsentEdits(editedTab, host, other)).toBe(true);
		expect(replacesUnsentEdits(editedTab, host, snapshotOf("none", null))).toBe(
			true,
		);
		expect(contentAfter(editedTab, host, other)).toBeNull();
	});

	it("is merged with them when it continues the document", () => {
		const newer = snapshotOf(FILE, doc("Plan", "R", "S"));
		expect(replacesUnsentEdits(editedTab, host, newer)).toBe(false);
		const merged = contentAfter(editedTab, host, newer);
		expect(merged?.title).toBe("Edited");
		expect(merged?.nodes.map((n) => n.id)).toEqual(["R", "S"]);
	});

	it("is taken as it is when the tab has no edits", () => {
		const tab = { schema: doc("Plan", "R"), filePath: FILE };
		const other = snapshotOf("/work/other.json", doc("Other", "X"));
		expect(replacesUnsentEdits(tab, host, other)).toBe(false);
		const newer = snapshotOf(FILE, doc("Plan", "R", "S"));
		expect(contentAfter(tab, host, newer)).toBe(newer.schema);
	});

	it("continues an unsaved document under a new key while nodes are shared", () => {
		const unsaved = baseAt("untitled:R", doc("Plan", "R", "S"));
		const tab = { schema: doc("Edited", "R", "S"), filePath: null };
		const reRooted = snapshotOf("untitled:S", doc("Plan", "S", "R"));
		expect(replacesUnsentEdits(tab, unsaved, reRooted)).toBe(false);
		const stranger = snapshotOf("untitled:X", doc("New", "X"));
		expect(replacesUnsentEdits(tab, unsaved, stranger)).toBe(true);
	});
});

describe("the tab's own document", () => {
	it("is one without a file that the base does not describe", () => {
		const mine = { schema: doc("Mine", "M"), filePath: null };
		expect(isOwnDocument(mine, NO_BASE)).toBe(true);
		expect(isOwnDocument(mine, baseAt(FILE, doc("Plan", "R")))).toBe(true);
		expect(isOwnDocument(mine, baseAt("untitled:M", doc("Mine", "M")))).toBe(
			false,
		);
		expect(isOwnDocument({ ...mine, filePath: FILE }, NO_BASE)).toBe(false);
	});
});

describe("keyAfterEdit", () => {
	it("follows the first root of an unsaved document and leaves a file alone", () => {
		expect(keyAfterEdit("untitled:R", doc("Plan", "S", "R"))).toBe(
			"untitled:S",
		);
		expect(keyAfterEdit(FILE, doc("Plan", "S"))).toBe(FILE);
	});
});

describe("baseOf", () => {
	it("copies the snapshot's schema", () => {
		const snapshot = snapshotOf(FILE, doc("Plan", "R"));
		const base = baseOf(snapshot);
		expect(base).toEqual({
			docKey: FILE,
			revision: 6,
			schema: snapshot.schema,
		});
		expect(base.schema).not.toBe(snapshot.schema);
	});
});

describe("baseAfterAnswer", () => {
	const base = baseAt(FILE, doc("Plan", "R"));
	const stamp = (docKey: string, revision = 9) => ({ docKey, revision });

	it("keeps the base when the answer has no stamp, or an older one", () => {
		expect(
			baseAfterAnswer(base, "loadFile", {}, { data: doc("X") }),
		).toBeNull();
		expect(baseAfterAnswer(base, "loadFile", {}, null)).toBeNull();
		expect(
			baseAfterAnswer(base, "loadFile", {}, { _sync: stamp(FILE, 4) }),
		).toBeNull();
	});

	it("takes the document the answer carries, on a copy", () => {
		const data = doc("Other", "X");
		const next = baseAfterAnswer(
			base,
			"loadFile",
			{},
			{
				data,
				_sync: stamp("/work/other.json"),
			},
		);
		expect(next).toEqual({
			docKey: "/work/other.json",
			revision: 9,
			schema: data,
		});
		expect(next?.schema).not.toBe(data);
	});

	it("has no document after a close", () => {
		expect(
			baseAfterAnswer(base, "closeFile", {}, { _sync: stamp("none") }),
		).toEqual({ docKey: "none", revision: 9, schema: null });
	});

	it("takes what the tab sent after Save As", () => {
		const sent = { schema: doc("Mine", "M") };
		expect(
			baseAfterAnswer(base, "saveFileAs", sent, {
				_sync: stamp("/work/new.json"),
			}),
		).toEqual({ docKey: "/work/new.json", revision: 9, schema: sent.schema });
	});

	it("keeps the content for the same document and gives up on an unknown one", () => {
		expect(
			baseAfterAnswer(base, "loadFile", {}, { _sync: stamp(FILE) }),
		).toEqual({ docKey: FILE, revision: 9, schema: base.schema });
		expect(
			baseAfterAnswer(base, "loadFile", {}, { _sync: stamp("/work/x.json") }),
		).toBeNull();
	});
});
