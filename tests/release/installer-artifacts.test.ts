// tests/release/installer-artifacts.test.ts
//
// Checks the names of what `bunx electrobun build --env=stable` left in
// packages/desktop/artifacts against scripts/release-assets.ts, the list that
// install.sh, install.ps1, the updater and release-verify depend on. A build
// machine only produces its own platform's files, so only those are checked;
// release-build.yml runs this once per platform.
//
// Names (Electrobun's api/shared/naming.ts, and real builds): on the stable
// channel the installer has no channel prefix (win-x64-RoadRaven-Setup.zip,
// linux-x64-RoadRaven-Setup.tar.gz, macos-arm64-RoadRaven.dmg), while the
// updater's files always do (stable-win-x64-update.json, ...). That is
// intentional, not a bug: 1.x clients rely on the updater names.
//
// `.patch` is checked only when present: a platform's first release has no
// predecessor and never produces one.
//
// Fail-loud semantics (W-06 fix): in CI we MUST fail loud if the artifacts dir
// is missing — that means the build step never produced anything, which is
// itself a release-blocker. Locally we still skip so devs can run the broader
// suite without a 5-minute Electrobun build first.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expectedAssets } from "../../scripts/release-assets";

const ARTIFACTS_DIR = join(process.cwd(), "packages/desktop/artifacts");
const hasArtifacts = existsSync(ARTIFACTS_DIR);

if (process.env.CI === "true" && !hasArtifacts) {
	throw new Error(
		`[installer-artifacts] CI=true but ${ARTIFACTS_DIR} does not exist. ` +
			`The 'electrobun build --env=stable' step must produce this directory ` +
			`before the smoke test runs. Skipping in CI is forbidden — that masks ` +
			`real release failures (W-06).`,
	);
}

const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = {
	win32: "win",
	linux: "linux",
	darwin: "macos",
};
const platform = `${OS_NAMES[process.platform]}-${process.arch}`;

describe.skipIf(!hasArtifacts)(`Installer artifacts for ${platform}`, () => {
	const files = hasArtifacts ? readdirSync(ARTIFACTS_DIR) : [];
	const expected = expectedAssets("99.0.0").filter((name) =>
		name.includes(platform),
	);

	it("the installer and the updater's files have the names a release needs", () => {
		expect(expected).toHaveLength(3);
		expect(files).toEqual(expect.arrayContaining(expected));
	});

	it("ships no .deb (R-01: Electrobun's Linux installer is a .tar.gz)", () => {
		expect(files.filter((f) => f.endsWith(".deb"))).toEqual([]);
	});

	it("names a delta patch correctly, when there is one", () => {
		for (const patch of files.filter((f) => f.endsWith(".patch"))) {
			expect(patch).toMatch(
				new RegExp(`^stable-${platform}-[a-z0-9]+\\.patch$`),
			);
		}
	});
});
