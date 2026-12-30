// The side panel's check fields: the text a person types becomes argv without
// a shell, and a check survives the trip through the form.
import { describe, expect, it } from "vitest";
import type { NodeCheck } from "../../../../../packages/core/src/check";
import {
	type CheckForm,
	checkToForm,
	formToCheck,
	parseCommand,
} from "../../../src/mainview/lib/checkForm";

const EMPTY = checkToForm(undefined);
const form = (fields: Partial<CheckForm>): CheckForm => ({
	...EMPTY,
	...fields,
});

describe("parseCommand", () => {
	it.each<[string, string[]]>([
		["bun run test", ["bun", "run", "test"]],
		["  bun \t run  ", ["bun", "run"]],
		['grep "a b" \'c "d"\'', ["grep", "a b", 'c "d"']],
		['--name="a b"', ["--name=a b"]],
		['bash -c "a && b | c > $D"', ["bash", "-c", "a && b | c > $D"]],
		["ls *.ts", ["ls", "*.ts"]],
		["", []],
		["   ", []],
	])("%j is argv %j", (line, argv) => {
		expect(parseCommand(line)).toEqual(argv);
	});

	it.each([
		"a && b",
		"a & b",
		"a | b",
		"a; b",
		"a > out",
		"a < in",
		"a `b`",
		"a $HOME",
	])("refuses the shell syntax in %j", (line) => {
		expect(parseCommand(line)).toBeNull();
	});

	it.each(['a "b', "a 'b", "it's"])("refuses the unclosed quote in %j", (l) => {
		expect(parseCommand(l)).toBeNull();
	});
});

describe("check to form and back", () => {
	it.each<[string, NodeCheck]>([
		["a command", { run: ["bun", "run", "test"], cwd: "packages/core" }],
		["words that need quotes", { run: ["bash", "-c", "a && b $X", 'c"d'] }],
		["files", { files: { changed: ["src/**", "a.ts"], unchanged: ["t/**"] } }],
		["one side of files", { files: { unchanged: ["t/**"] } }],
		["a branch and a pull request", { landedOn: "origin/main", pr: "merged" }],
	])("keeps %s", (_name, check) => {
		expect(formToCheck(checkToForm(check))).toEqual(check);
	});

	it("leaves base out: the app writes it, not the form", () => {
		const check = { landedOn: "main", base: "a".repeat(40) };
		expect(formToCheck(checkToForm(check))).toEqual({ landedOn: "main" });
	});
});

describe("formToCheck", () => {
	it("trims the fields and drops empty patterns", () => {
		expect(
			formToCheck(form({ cwd: " ", changed: " a , ,b,", landedOn: " main " })),
		).toEqual({ files: { changed: ["a", "b"] }, landedOn: "main" });
	});

	it.each<[string, Partial<CheckForm>, string]>([
		["shell syntax", { command: "a && b" }, "runs without a shell"],
		["no condition", { cwd: "src" }, "needs at least one of run"],
		["a folder outside", { command: "a", cwd: "../x" }, "cwd must be a folder"],
		["a hidden character", { command: "a \u202eb" }, "run.1 must not hold"],
		["a bad branch", { landedOn: "a b" }, "landedOn must be a branch name"],
	])("says what is wrong with %s", (_name, fields, message) => {
		expect(formToCheck(form(fields))).toContain(message);
	});
});
