import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

export const linksWork = canSymlink();
