// scripts/release-assets.ts
//
// The files every GitHub release must have. The one list: release-verify.ts
// checks a published release against it, release.ts the build of a rehearsal.
import { compareVersions } from "./release-text.ts";

// Names from Electrobun's packages/desktop/.hutch/devkit/api/shared/naming.ts:
// installers have no channel prefix on stable, updater files do. Left out on
// purpose: `stable-*.patch` (a first release has none) and
// `stable-*-checksum.json` (Electrobun 2.0.8 writes it, but an update works
// without it).
const everyRelease = [
	"linux-x64-RoadRaven-Setup.tar.gz",
	"SHA256SUMS",
	"stable-linux-x64-RoadRaven.tar.zst",
	"stable-linux-x64-update.json",
	"stable-win-x64-RoadRaven.tar.zst",
	"stable-win-x64-update.json",
	"win-x64-RoadRaven-Setup.zip",
];

const macos = ["arm64", "x64"].flatMap((arch) => [
	`macos-${arch}-RoadRaven.dmg`,
	`stable-macos-${arch}-RoadRaven.app.tar.zst`,
	`stable-macos-${arch}-update.json`,
]);

// The last release without a macOS build. Verifying it or an older one must
// not fail for files it never had.
const LAST_WITHOUT_MACOS = "0.9.4";

export function expectedAssets(version: string): string[] {
	return compareVersions(version, LAST_WITHOUT_MACOS) > 0 ? [...everyRelease, ...macos] : everyRelease;
}
