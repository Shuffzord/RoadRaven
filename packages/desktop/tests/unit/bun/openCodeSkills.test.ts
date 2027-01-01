import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	installOpenCodeSkills,
	refreshOpenCodeSkills,
} from "../../../src/bun/openCodeSkills";

const REPO_SKILLS = join(
	__dirname,
	"../../../../../plugins/claude-code/skills",
);

/** Windows refuses file links (EPERM) without Developer Mode or admin rights. */
function canLinkFiles(): boolean {
	const dir = mkdtempSync(join(tmpdir(), "rr-can-link-"));
	try {
		symlinkSync(join(dir, "file"), join(dir, "link"), "file");
		return true;
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "EPERM") return false;
		throw e;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
const fileLinksWork = canLinkFiles();

describe("OpenCode skills", () => {
	let sandbox: string;
	let bundle: string;
	let target: string;
	let record: string;

	function write(root: string, rel: string, text: string) {
		const path = join(root, rel);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text, "utf-8");
	}
	const read = (rel: string) => readFileSync(join(target, rel), "utf-8");
	const install = () => installOpenCodeSkills(bundle, target, record);
	const refresh = () => refreshOpenCodeSkills(bundle, target, record);
	const statuses = (steps: { status: string }[]) => steps.map((s) => s.status);

	beforeEach(() => {
		sandbox = mkdtempSync(join(tmpdir(), "rr-oc-skills-"));
		bundle = join(sandbox, "bundle");
		target = join(sandbox, "opencode", "skills");
		record = join(sandbox, "data", "opencode-skills.json");
		write(bundle, "orchestrate/SKILL.md", "orchestrate v1");
		write(bundle, "orchestrate/references/checks.md", "checks v1");
		write(bundle, "work-node/SKILL.md", "work-node v1");
	});
	afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

	it("installs the repository's two skills with their reference files", () => {
		bundle = REPO_SKILLS;
		const steps = install();
		expect(steps.map((s) => [s.id, s.status, s.host])).toEqual([
			["skill-orchestrate", "ok", "opencode"],
			["skill-work-node", "ok", "opencode"],
		]);
		for (const rel of [
			"orchestrate/SKILL.md",
			"orchestrate/references/app-unavailable.md",
			"work-node/references/report-template.md",
		]) {
			expect(read(rel)).toBe(readFileSync(join(REPO_SKILLS, rel), "utf-8"));
		}
	});

	it("an app update brings unedited skills up to date, added and dropped files included", () => {
		install();
		write(bundle, "orchestrate/SKILL.md", "orchestrate v2");
		write(bundle, "orchestrate/references/new.md", "new");
		rmSync(join(bundle, "orchestrate/references/checks.md"));
		expect(statuses(refresh())).toEqual(["ok", "ok"]);
		expect(read("orchestrate/SKILL.md")).toBe("orchestrate v2");
		expect(read("orchestrate/references/new.md")).toBe("new");
		expect(existsSync(join(target, "orchestrate/references/checks.md"))).toBe(
			false,
		);
	});

	it.each([
		["install", install],
		["refresh", refresh],
	])("%s leaves a skill with one edited file alone, all of it, and says so", (_, run) => {
		install();
		write(target, "orchestrate/references/checks.md", "my checks");
		write(bundle, "orchestrate/SKILL.md", "orchestrate v2");
		write(bundle, "work-node/SKILL.md", "work-node v2");
		const steps = run();
		expect(statuses(steps)).toEqual(["skipped", "ok"]);
		expect(steps[0].detail).toContain(join(target, "orchestrate"));
		// OpenCode also finds a renamed copy inside skills/, and may pick it.
		expect(steps[0].detail).toContain(`out of ${target}`);
		expect(read("orchestrate/SKILL.md")).toBe("orchestrate v1");
		expect(read("orchestrate/references/checks.md")).toBe("my checks");
		expect(read("work-node/SKILL.md")).toBe("work-node v2");
	});

	it("does not touch the user's own skill of the same name, now or after an update", () => {
		write(target, "work-node/SKILL.md", "mine");
		expect(statuses(install())).toEqual(["ok", "skipped"]);
		refresh();
		expect(read("work-node/SKILL.md")).toBe("mine");
	});

	it("does not write through a linked skill folder", () => {
		const checkout = join(sandbox, "checkout");
		write(checkout, "SKILL.md", "work-node v1");
		mkdirSync(target, { recursive: true });
		symlinkSync(checkout, join(target, "work-node"), "junction");
		expect(statuses(install())).toEqual(["ok", "skipped"]);
		write(bundle, "work-node/SKILL.md", "work-node v2");
		refresh();
		expect(readFileSync(join(checkout, "SKILL.md"), "utf-8")).toBe(
			"work-node v1",
		);
	});

	it.for([
		["a file", "orchestrate/SKILL.md", "orchestrate v1"],
		["a dangling file", "orchestrate/SKILL.md", null],
		["a folder", "orchestrate/references", "checks v1"],
	] as const)("leaves a skill alone in which %s is a link", ([, rel, text], {
		skip,
	}) => {
		const isFolder = rel.endsWith("references");
		skip(!isFolder && !fileLinksWork, "this account cannot create file links");
		install();
		const elsewhere = join(sandbox, "dotfiles");
		rmSync(join(target, rel), { recursive: true });
		if (text) write(elsewhere, isFolder ? "checks.md" : "SKILL.md", text);
		const to = isFolder ? elsewhere : join(elsewhere, "SKILL.md");
		symlinkSync(to, join(target, rel), isFolder ? "junction" : "file");
		write(bundle, "orchestrate/SKILL.md", "orchestrate v2");
		write(bundle, "orchestrate/references/checks.md", "checks v2");
		for (const run of [refresh, install]) {
			expect(statuses(run())).toEqual(["skipped", "ok"]);
			expect(lstatSync(join(target, rel)).isSymbolicLink()).toBe(true);
		}
		if (text && isFolder) {
			expect(readFileSync(join(elsewhere, "checks.md"), "utf-8")).toBe(text);
		}
	});

	it("catches up after an update whose record could not be written", () => {
		install();
		rmSync(join(bundle, "orchestrate/references/checks.md"));
		write(bundle, "orchestrate/SKILL.md", "orchestrate v2");
		mkdirSync(`${record}.roadraven-tmp`);
		expect(refresh()[0].status).toBe("error");
		rmSync(`${record}.roadraven-tmp`, { recursive: true });
		expect(statuses(refresh())).toEqual(["ok", "ok"]);
		expect(existsSync(join(target, "orchestrate/references/checks.md"))).toBe(
			false,
		);
	});

	it("refresh installs nothing for a user who never clicked install", () => {
		expect(refresh()).toEqual([]);
		expect(existsSync(target)).toBe(false);
	});

	it("refresh does not bring back a deleted skill; clicking install does", () => {
		install();
		rmSync(join(target, "orchestrate"), { recursive: true });
		expect(statuses(refresh())).toEqual(["skipped", "ok"]);
		expect(existsSync(join(target, "orchestrate"))).toBe(false);
		expect(statuses(install())).toEqual(["ok", "ok"]);
		expect(read("orchestrate/SKILL.md")).toBe("orchestrate v1");
	});

	it("finishes an update that was cut off before the record was written", () => {
		install();
		write(bundle, "orchestrate/SKILL.md", "orchestrate v2");
		write(target, "orchestrate/SKILL.md", "orchestrate v2");
		expect(statuses(refresh())).toEqual(["ok", "ok"]);
		write(bundle, "orchestrate/SKILL.md", "orchestrate v3");
		refresh();
		expect(read("orchestrate/SKILL.md")).toBe("orchestrate v3");
	});

	it("an unreadable record overwrites nothing the user changed", () => {
		install();
		writeFileSync(record, "{ not json", "utf-8");
		write(target, "orchestrate/SKILL.md", "mine");
		expect(statuses(install())).toEqual(["skipped", "ok"]);
		expect(read("orchestrate/SKILL.md")).toBe("mine");
	});

	it("reports an error when the app has no skills to install", () => {
		rmSync(bundle, { recursive: true });
		expect(statuses(install())).toEqual(["error", "error"]);
		expect(existsSync(target)).toBe(false);
	});

	it("one skill that cannot be written does not stop the other", () => {
		mkdirSync(join(target, "orchestrate", "SKILL.md"), { recursive: true });
		expect(statuses(install())).toEqual(["error", "ok"]);
	});
});
