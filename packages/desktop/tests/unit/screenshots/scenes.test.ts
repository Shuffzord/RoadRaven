import { describe, expect, it } from "vitest";
import {
	type RoadmapNode,
	RoadmapSchemaSchema,
	statusListProblem,
} from "../../../../core/src/schema";
import {
	categoryOf,
	isDeclaredStatus,
	STATUS_CATEGORIES,
} from "../../../../core/src/statusCategory";
import {
	buildFixture,
	FIXTURE_IDS,
} from "../../../scripts/screenshots/fixtures/index";
import {
	eventRows,
	resolveNodeRef,
} from "../../../scripts/screenshots/sceneLoader";
import {
	getScene,
	SCENE_IDS,
	SCENES,
} from "../../../scripts/screenshots/scenes";
import {
	clampKnobs,
	KNOB_DEFAULTS,
} from "../../../src/mainview/lib/layoutKnobs";
import {
	isLogoFxVariant,
	LOGO_FX_VARIANT,
} from "../../../src/mainview/lib/logoFx/constants";

function walk(nodes: readonly RoadmapNode[]): RoadmapNode[] {
	return nodes.flatMap((node) => [node, ...walk(node.children ?? [])]);
}

function pluginIdOf(node: RoadmapNode): string | undefined {
	const plugin = node.plugin as { id?: string } | undefined;
	return plugin?.id;
}

const byId = SCENES.map((scene) => [scene.id, scene] as const);

describe("SCENES", () => {
	it("ids are unique and SCENE_IDS mirrors the catalog", () => {
		expect(new Set(SCENE_IDS).size).toBe(SCENES.length);
		expect(SCENE_IDS).toEqual(SCENES.map((scene) => scene.id));
	});

	it("is the RoadRaven timeline, its detail, the CFA overview, the logo-effect scenes, the event log, then the SDLC flow", () => {
		expect(SCENE_IDS).toEqual([
			"rr-timeline",
			"rr-detail",
			"cfa-overview",
			"rr-fx-circuit",
			"rr-fx-aurora",
			"rr-events",
			"sdlc-flow",
		]);
	});

	it("the default capture (SCENE_IDS[0]) is still rr-timeline and has no logoFx", () => {
		expect(SCENE_IDS[0]).toBe("rr-timeline");
		expect(SCENES[0]).not.toHaveProperty("logoFx");
	});

	it("only the two rr-fx scenes carry logoFx, with the circuit and aurora variants", () => {
		const withFx = SCENES.filter((scene) => scene.logoFx);
		expect(withFx.map((scene) => scene.id)).toEqual([
			"rr-fx-circuit",
			"rr-fx-aurora",
		]);
		expect(withFx.map((scene) => scene.logoFx?.variant)).toEqual([
			LOGO_FX_VARIANT.CIRCUIT_PULSE,
			LOGO_FX_VARIANT.STATUS_AURORA,
		]);
	});

	// effects.ts keeps its durations private; the shortest effect (shimmer) is
	// 1900 ms, so that is the plain upper bound every freeze point must beat.
	it.each(
		byId.filter(([, scene]) => scene.logoFx),
	)("%s: logoFx names a real variant and a freeze point mid-flight", (_id, scene) => {
		const fx = scene.logoFx;
		expect(isLogoFxVariant(fx?.variant)).toBe(true);
		expect(fx?.atMs).toBeGreaterThan(0);
		expect(fx?.atMs).toBeLessThan(1900);
	});

	it.each(byId)("%s is a well-formed preset", (_id, scene) => {
		expect(FIXTURE_IDS).toContain(scene.fixture);
		expect(["TB", "LR"]).toContain(scene.layout);
		expect(scene.viewport.width).toBeGreaterThanOrEqual(800);
		expect(scene.viewport.height).toBeGreaterThanOrEqual(600);
		expect(scene).not.toHaveProperty("expectedCards");
	});

	it.each(byId)("%s sets at most one collapse policy", (_id, scene) => {
		expect(
			scene.collapsed !== undefined && scene.collapseDepth !== undefined,
		).toBe(false);
	});

	it.each(byId)("%s: every knob is inside its clamp range", (_id, scene) => {
		const knobs = { ...KNOB_DEFAULTS, ...scene.knobs };
		expect(clampKnobs(knobs)).toEqual(knobs);
	});

	it.each(byId)("%s names a focal node for promo crops", (_id, scene) => {
		expect(scene.focal).toBeTruthy();
	});

	it.each(
		byId,
	)("%s: every collapsed and node ref resolves in its fixture", async (_id, scene) => {
		const fixture = await buildFixture(scene.fixture);
		const ids = new Set(walk(fixture.schema.nodes).map((node) => node.id));
		const refs = [
			...(scene.collapsed ?? []),
			scene.subtreeRoot,
			scene.selectedNode,
			scene.focal,
			scene.statusMenuOn,
		].filter((ref): ref is string => ref !== undefined);
		for (const ref of refs) {
			expect(ids, ref).toContain(resolveNodeRef(ref, fixture));
		}
	});
});

describe("roadraven fixture", () => {
	it("parses and badges claude-code and github-actions work, leaving some unbadged", async () => {
		const { schema } = await buildFixture("roadraven");
		expect(() => RoadmapSchemaSchema.parse(schema)).not.toThrow();
		const ids = walk(schema.nodes).map(pluginIdOf);
		expect(ids).toContain("claude-code");
		expect(ids).toContain("github-actions");
		expect(ids).toContain(undefined);
	});

	it("anchors name the current version and its active phase", async () => {
		const { schema, anchors } = await buildFixture("roadraven");
		const nodes = walk(schema.nodes);
		const current = nodes.find(({ id }) => id === anchors.current);
		const phase = nodes.find(({ id }) => id === anchors.currentPhase);
		expect(current?.status).toBe("in-progress");
		expect(phase?.status).toBe("in-progress");
		expect(current?.children).toContain(phase);
	});
});

describe("sdlc fixture", () => {
	it("parses with the app's schema and its status list passes the new-list rules", async () => {
		const { schema } = await buildFixture("sdlc");
		expect(() => RoadmapSchemaSchema.parse(schema)).not.toThrow();
		expect(statusListProblem(schema.statusConfig ?? [])).toBeNull();
	});

	it("declares every status a node uses, and every declared status is used", async () => {
		const { schema } = await buildFixture("sdlc");
		const used = new Set(walk(schema.nodes).map((node) => node.status));
		for (const status of used) {
			expect(isDeclaredStatus(schema, status), status).toBe(true);
		}
		const declared = (schema.statusConfig ?? []).map(({ id }) => id);
		expect(new Set(declared)).toEqual(used);
	});

	it("spans all four categories and links some cards to a pull request", async () => {
		const { schema } = await buildFixture("sdlc");
		const categories = new Set(
			(schema.statusConfig ?? []).map(({ id }) => categoryOf(schema, id)),
		);
		expect([...categories].sort()).toEqual([...STATUS_CATEGORIES].sort());
		const prs = walk(schema.nodes).filter((node) => node.git?.pr);
		expect(prs.length).toBeGreaterThan(0);
	});
});

describe("event log scenes", () => {
	it("only rr-events opens the event log", () => {
		const withLog = SCENES.filter((scene) => scene.eventLog);
		expect(withLog.map((scene) => scene.id)).toEqual(["rr-events"]);
	});

	it("rr-events: every row names a fixture node, and each node's last row is its status in the fixture", async () => {
		const scene = getScene("rr-events");
		const fixture = await buildFixture(scene.fixture);
		const byId = new Map(walk(fixture.schema.nodes).map((n) => [n.id, n]));
		const last = new Map<string, string>();
		for (const event of scene.eventLog?.events ?? []) {
			const node = byId.get(resolveNodeRef(event.node, fixture) ?? "");
			expect(node, event.node).toBeDefined();
			last.set(event.node, event.status);
		}
		for (const [id, status] of last) {
			expect(byId.get(id)?.status, id).toBe(status);
		}
	});

	it("eventRows stamps each row back from now, oldest first, and is empty without a log", async () => {
		const scene = getScene("rr-events");
		const fixture = await buildFixture(scene.fixture);
		const now = Date.parse("2026-12-18T12:00:00.000Z");
		const rows = eventRows(scene, fixture, now);
		const events = scene.eventLog?.events ?? [];
		expect(rows).toHaveLength(events.length);
		expect(rows[0]).toMatchObject({
			nodeId: events[0].node,
			status: events[0].status,
			source: events[0].source,
			timestamp: new Date(now - events[0].agoSec * 1000).toISOString(),
		});
		const times = rows.map((row) => Date.parse(row.timestamp ?? ""));
		expect(times).toEqual([...times].sort((a, b) => a - b));
		expect(eventRows(getScene("rr-detail"), fixture, now)).toEqual([]);
	});
});
