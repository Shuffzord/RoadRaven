import { expect, it } from "vitest";
import { doneClaims } from "../../../../packages/core/src/check";

const check = { run: ["a"] };
const node = (id: string, more = {}) => ({ id, ...more });
const claims = (nodes: Parameters<typeof doneClaims>[0]) =>
	Object.fromEntries(
		[...doneClaims(nodes, ({ id }) => id.startsWith("done"))].map(
			([id, checks]) => [id, [...checks]],
		),
	);

it("asks of a done node its guard, the nearest one above, and all below", () => {
	expect(
		claims([
			node("done-goal", {
				children: [
					node("a", {
						check,
						children: [
							node("done-task"),
							node("done-look", { type: "uat" }),
							node("done-own", { check, children: [node("done-deep")] }),
						],
					}),
					node("done-bare"),
				],
			}),
		]),
	).toEqual({
		"done-goal": ["a", "done-own"],
		"done-task": ["a"],
		"done-look": [],
		"done-own": ["done-own"],
		"done-deep": ["done-own"],
		"done-bare": [],
	});
});

it("adds up the claims of nodes that share an id", () => {
	const nodes = [node("done"), node("a", { check, children: [node("done")] })];
	expect(claims(nodes)).toEqual({ done: ["a"] });
});
