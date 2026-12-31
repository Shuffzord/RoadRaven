import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followPlans } from "../../src/plans/follow";

/** Windows refuses links without Developer Mode or admin rights. */
function canSymlink(): boolean {
	const dir = mkdtempSync(join(tmpdir(), "can-link-"));
	try {
		symlinkSync(dir, join(dir, "link"), "dir");
		return true;
	} catch {
		return false;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
const linksWork = canSymlink();
const NEEDS_LINKS = linksWork ? "" : " [skipped: cannot create symlinks here]";

const OUTSIDE = '{"version":"1.0","title":"mine","statusConfig":[],"nodes":[]}';

describe.skipIf(!linksWork)(
	`a view path that is a link out of the folder${NEEDS_LINKS}`,
	() => {
		let repo: string;
		let outside: string;
		beforeEach(() => {
			repo = mkdtempSync(join(tmpdir(), "link-repo-"));
			outside = mkdtempSync(join(tmpdir(), "link-outside-"));
			writeFileSync(join(repo, "TODO.md"), "- [ ] one\n");
			writeFileSync(join(outside, "plans.roadmap.json"), OUTSIDE);
		});
		afterEach(() => {
			rmSync(repo, { recursive: true, force: true });
			rmSync(outside, { recursive: true, force: true });
		});

		const refused = () => {
			const say = vi.fn();
			const following = followPlans(repo, say);
			following?.stop();
			expect(following).toBeNull();
			expect(say).toHaveBeenCalledWith(expect.stringContaining("link"));
			expect(readFileSync(join(outside, "plans.roadmap.json"), "utf-8")).toBe(
				OUTSIDE,
			);
		};

		it("is not written through when the file is the link", () => {
			mkdirSync(join(repo, ".roadraven"));
			symlinkSync(
				join(outside, "plans.roadmap.json"),
				join(repo, ".roadraven", "plans.roadmap.json"),
			);
			refused();
		});

		it("is not written through when the folder is the link", () => {
			symlinkSync(outside, join(repo, ".roadraven"));
			refused();
		});
	},
);
