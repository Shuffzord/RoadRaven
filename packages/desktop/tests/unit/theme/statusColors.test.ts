// Status colours per roadmap (st-theme): the lookup, the review family that
// keeps building and review apart, and the contrast a custom colour gets.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	NEW_ROADMAP_STATUS_CONFIG,
	type StatusCategory,
} from "../../../../../packages/core/src/statusCategory";
import {
	composite,
	contrastRatio,
	lintTheme,
	parseColor,
	type RGB,
} from "../../../../../shared/contrast";
import {
	CATEGORY_TOKEN_STATUS,
	CONTRAST_PAIRS,
	STATUS_TOKENS,
} from "../../../../../shared/themeContract";
import {
	resolveTheme,
	statusColors,
	type ThemeFile,
} from "../../../../../shared/themeSchema";
import { getBuiltInTheme, THEME_IDS } from "../../../src/mainview/themes";
import { ThemeFileSchema } from "../../../src/theme/themeFileSchema";

/** The value a CSS colour string paints with this token map. */
function paint(value: string, tokens: Record<string, string>): string {
	if (!value.startsWith("var(")) return value;
	for (const name of value.match(/--rv-[a-z-]+/g) ?? []) {
		if (tokens[name] !== undefined) return tokens[name];
	}
	throw new Error(`${value} resolves to nothing`);
}

function rgb(value: string): RGB {
	const c = parseColor(value);
	if (!c) throw new Error(`not a colour: ${value}`);
	return [c[0], c[1], c[2]];
}

const distance = (a: RGB, b: RGB) =>
	Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const themes = THEME_IDS.map((id) => {
	const file = getBuiltInTheme(id) as ThemeFile;
	return { id, file, tokens: resolveTheme(file), mode: file.meta.mode };
});

const DEFAULT_SET = { statusConfig: NEW_ROADMAP_STATUS_CONFIG };

describe("statusColors: which tokens a status takes", () => {
	it("a status without its own tokens takes its category's tokens", () => {
		const cats: StatusCategory[] = ["open", "active", "waiting", "done"];
		for (const category of cats) {
			const schema = { statusConfig: [{ id: "x", label: "X", category }] };
			const own = STATUS_TOKENS[CATEGORY_TOKEN_STATUS[category]];
			expect(statusColors(schema, "x", null).card).toContain(own.card);
		}
	});

	it("a custom entry without a category reads as open", () => {
		const schema = { statusConfig: [{ id: "old", label: "Old" }] };
		expect(statusColors(schema, "old", null).ink).toBe(
			`var(${STATUS_TOKENS["not-started"].ink})`,
		);
	});

	it("an invalid colour is ignored: the category tokens stay", () => {
		const schema = {
			statusConfig: [
				{ id: "x", label: "X", category: "done" as const, color: "hotpink" },
			],
		};
		const { tokens, mode } = themes[0];
		expect(statusColors(schema, "x", { tokens, mode }).card).toContain(
			STATUS_TOKENS.completed.card,
		);
	});

	it("the four built-in ids keep their own tokens", () => {
		expect(statusColors({}, "completed", null).bg).toBe(
			`var(${STATUS_TOKENS.completed.bg})`,
		);
	});
});

describe("building and review of the default set", () => {
	it.each(themes)("$id: are distinguishable on the card and the badge", (t) => {
		const theme = { tokens: t.tokens, mode: t.mode };
		const b = statusColors(DEFAULT_SET, "building", theme);
		const r = statusColors(DEFAULT_SET, "review", theme);
		for (const role of ["card", "fg", "ink"] as const) {
			const d = distance(
				rgb(paint(b[role], t.tokens)),
				rgb(paint(r[role], t.tokens)),
			);
			expect(
				d,
				`${role}: ${paint(b[role], t.tokens)} vs ${paint(r[role], t.tokens)}`,
			).toBeGreaterThanOrEqual(60);
		}
	});

	it("the review pairs are registered and pass in every shipped theme", () => {
		const ids = CONTRAST_PAIRS.map((p) => p.id);
		for (const id of [
			"badge-review",
			"stripe-review",
			"ribbon-review",
			"status-review-vs-surface",
		]) {
			expect(ids).toContain(id);
		}
		for (const t of themes) {
			const failing = lintTheme(t.tokens)
				.filter((f) => f.pairId.includes("review") && !f.pass)
				.map((f) => `${t.id} ${f.pairId} ${f.ratio.toFixed(2)}`);
			expect(failing).toEqual([]);
		}
	});
});

describe("a user theme file written before status categories", () => {
	const raw = JSON.parse(
		readFileSync(
			resolve(__dirname, "fixtures/user-theme-before-categories.json"),
			"utf8",
		),
	);

	it("still validates and gets a review family that passes its pairs", () => {
		const parsed = ThemeFileSchema.safeParse(raw);
		expect(parsed.success).toBe(true);
		const tokens = resolveTheme(raw as ThemeFile);
		expect(tokens[STATUS_TOKENS.review.card]).toMatch(/^#[0-9a-f]{6}$/);
		const failing = lintTheme(tokens)
			.filter((f) => f.pairId.includes("review") && !f.pass)
			.map((f) => f.pairId);
		expect(failing).toEqual([]);
	});
});

describe("a custom statusConfig colour", () => {
	const GRID = [
		"#000000",
		"#ffffff",
		"#808080",
		"#b48cff",
		"#ffd400",
		"#00ff00",
		"#0000ff",
		"#ff0000",
		"rgba(255, 0, 128, 0.5)",
	];

	it.each(themes)("$id: every derived ink meets its contrast minimum", (t) => {
		const theme = { tokens: t.tokens, mode: t.mode };
		const node = rgb(t.tokens["--rv-bg-node"]);
		const surface = rgb(t.tokens["--rv-bg-surface"]);
		const failures: string[] = [];
		for (const color of GRID) {
			const schema = {
				statusConfig: [
					{ id: "c", label: "C", category: "waiting" as const, color },
				],
			};
			const c = statusColors(schema, "c", theme);
			const fill = parseColor(paint(c.bg, t.tokens));
			if (!fill) throw new Error("fill");
			const badge = composite(fill, node);
			const checks: [string, RGB, RGB, number][] = [
				["card", rgb(paint(c.card, t.tokens)), node, 3],
				["fg", rgb(paint(c.fg, t.tokens)), badge, 4.5],
				["ink", rgb(paint(c.ink, t.tokens)), surface, 3],
			];
			for (const [role, ink, bg, min] of checks) {
				const ratio = contrastRatio(ink, bg);
				if (ratio < min) failures.push(`${color} ${role} ${ratio.toFixed(2)}`);
			}
		}
		expect(failures).toEqual([]);
	});

	it("is tinted: a dark theme keeps a colour that already passes", () => {
		const dark = themes.find((t) => t.id === "dark");
		if (!dark) throw new Error("dark");
		const schema = {
			statusConfig: [
				{ id: "c", label: "C", category: "open" as const, color: "#b48cff" },
			],
		};
		expect(
			statusColors(schema, "c", { tokens: dark.tokens, mode: "dark" }).card,
		).toBe("#b48cff");
	});
});
