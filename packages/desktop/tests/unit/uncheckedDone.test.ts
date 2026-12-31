import { expect, it } from "vitest";
import { uncheckedDone } from "../../../../packages/core/src/check";

const check = { run: ["a"] };
const leaf = (id: string, more = {}) => ({ id, ...more });
const isDone = ({ id }: { id: string }) => id.startsWith("done");

it("names done leaves without a check above or on them, in a plan that uses checks", () => {
	const nodes = [
		{
			id: "done-goal",
			children: [
				{ id: "a", check, children: [leaf("done-covered")] },
				leaf("done-bare"),
				leaf("done-look", { type: "uat" }),
				leaf("open"),
			],
		},
	];
	expect(uncheckedDone(nodes, isDone)).toEqual(["done-bare"]);
	expect(uncheckedDone([leaf("done-bare")], isDone)).toEqual([]);
});
