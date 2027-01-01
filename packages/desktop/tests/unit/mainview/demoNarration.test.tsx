// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Narration } from "../../../src/mainview/demo/DemoApp";
import { DEMO_LINK } from "../../../src/mainview/demo/demoLink";

vi.mock("../../../src/mainview/rpc", () => ({ electroview: null }));

it("offers the finished roadmap as a share link, once the run is over", () => {
	const line = { tag: "RoadRaven", text: "The end." };
	const { rerender } = render(<Narration line={line} isOver={false} />);
	expect(screen.queryByRole("link")).toBeNull();
	rerender(<Narration line={line} isOver />);
	const link = screen.getByRole("link", { name: /as a share link/ });
	expect(link.getAttribute("href")).toBe(`../view/${DEMO_LINK}`);
});
