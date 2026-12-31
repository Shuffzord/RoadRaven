/** The plan tests keep their copies of plan files out of the real data folder. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

if (expect.getState().testPath?.replace(/\\/g, "/").includes("/tests/plans/")) {
	const home = mkdtempSync(join(tmpdir(), "plans-home-"));
	Object.assign(process.env, {
		HOME: home,
		XDG_CONFIG_HOME: join(home, ".config"),
		LOCALAPPDATA: join(home, "local"),
	});
}
