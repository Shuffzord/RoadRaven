// scripts/release-text.ts
//
// The pure text and version functions behind `bun run release`
// (scripts/release.ts). No file, network or process access here, so
// tests/release/release.test.ts can check each one directly.

/** Below 0, 0 or above 0, like a sort comparator. Stable X.Y.Z only. */
export function compareVersions(a: string, b: string): number {
	const right = b.split(".").map(Number);
	const difference = a.split(".").map((part, i) => Number(part) - right[i]);
	return difference.find((d) => d !== 0) ?? 0;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const headingOf = (name: string) => new RegExp(`^## \\[${escaped(name)}\\].*$`, "m");

/** The body of `## [name]` up to the next version heading; null without that heading. */
export function changelogSection(changelog: string, name: string): string | null {
	const heading = headingOf(name).exec(changelog);
	if (!heading) return null;
	const rest = changelog.slice(heading.index + heading[0].length);
	const end = rest.search(/^## \[/m);
	return (end < 0 ? rest : rest.slice(0, end)).trim();
}

/** The section that becomes the release: `[X.Y.Z]` if someone wrote it, else `[Unreleased]`. */
export function pendingSection(changelog: string, version: string): string | null {
	return changelogSection(changelog, version) ?? changelogSection(changelog, "Unreleased");
}

/** Sets the pending section's heading to `## [version] - date`. */
export function dateChangelog(changelog: string, version: string, date: string): string {
	const name = changelogSection(changelog, version) === null ? "Unreleased" : version;
	return changelog.replace(headingOf(name), `## [${version}] - ${date}`);
}

/**
 * Moves the version pins of README.md and docs/ from `previous` to `next`.
 * Mentions of the version as history ("since v0.9.3", "v0.9.3 or later") stay.
 * `left` is every line that still names `previous`, for a person to check.
 */
export function replacePins(text: string, previous: string, next: string): { text: string; left: string[] } {
	const old = `${escaped(previous)}(?![\\w-]|\\.\\d)`;
	const history = "(?<!\\b(?:since|from|until|before|after|in|by|to|through)[\\s>*`]+v)";
	const range = "(?![*`]*\\s+(?:or|and)\\s+(?:later|newer|above|up|older|earlier|below)\\b)";
	const pins = [
		`(?<=@roadraven/mcp@)${old}`,
		// docs/mcp-install.md: "Every command below pins the exact version, `0.9.4`."
		`(?<=pins the exact version, \`)${old}`,
		`${history}(?<=(?<!\\w)v)${old}${range}`,
	];
	let updated = text;
	for (const pin of pins) updated = updated.replace(new RegExp(pin, "gi"), next);
	const stale = new RegExp(`(?<![\\d.])${old}`);
	return { text: updated, left: updated.split("\n").filter((line) => stale.test(line)) };
}

/** The id in the log of release.yml's "Publish @roadraven/mcp" job; the last one if it staged twice. */
export function parseStageId(log: string, version: string): string | null {
	const line = new RegExp(`\\+ @roadraven/mcp@${escaped(version)} \\(staged with id ([0-9a-f-]{36})\\)`, "g");
	return [...log.matchAll(line)].at(-1)?.[1] ?? null;
}

// GitHub shows a line break inside a paragraph of a release body as a line
// break, and the changelog is wrapped at 72 columns: join each paragraph.
function unwrap(markdown: string): string {
	const out: string[] = [];
	let inFence = false;
	for (const line of markdown.split(/\r?\n/)) {
		const fence = line.trimStart().startsWith("```");
		const startsBlock = fence || inFence || !out.length || /^\s*(?:$|[-*] |\d+\. |[#>|])/.test(line);
		if (startsBlock || /^(?:\s*$|#|\s*```)/.test(out[out.length - 1])) out.push(line);
		else out[out.length - 1] += ` ${line.trim()}`;
		if (fence) inFence = !inFence;
	}
	return out.join("\n");
}

export const notesTitle = (version: string) => `## RoadRaven v${version}`;

/** The GitHub release body: the changelog section plus how to install and update. */
export function releaseNotes(changelog: string, version: string, repo: string): string {
	const raw = `https://raw.githubusercontent.com/${repo}/master`;
	const versions = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]);
	const previous = versions[versions.indexOf(version) + 1];
	return `${notesTitle(version)}

${unwrap(changelogSection(changelog, version) ?? "")}

### Install

Desktop app:

    # Windows x64 (PowerShell)
    irm ${raw}/install.ps1 | iex

    # Linux x86_64 and macOS (Apple Silicon and Intel)
    curl -fsSL ${raw}/install.sh | sh

Then open the Setup Wizard and choose Claude Code: it installs the plugin for you. To install it by hand (Node.js >= 24):

    /plugin marketplace add ${repo}
    /plugin install roadraven@roadraven

**Already on the plugin?** Update the app; RoadRaven then offers **Update now**. Or run these, then restart Claude Code:

    /plugin marketplace update roadraven
    /plugin update roadraven@roadraven
    /plugin install roadraven-hud@roadraven

Any other MCP host:

    claude mcp add -s user roadraven -- npx -y @roadraven/mcp@${version}

Installed apps from 0.9.0 offer this update in-app. Every release ships \`SHA256SUMS\`.

Full changelog: [CHANGELOG.md](https://github.com/${repo}/blob/master/CHANGELOG.md)${previous ? ` · [v${previous}...v${version}](https://github.com/${repo}/compare/v${previous}...v${version})` : ""}
`;
}

/** What is wrong with `npm pack --dry-run --json` output for @roadraven/mcp; empty when nothing is. */
export function packProblems(packJson: string, version: string): string[] {
	const [pack] = JSON.parse(packJson) as { id: string; files: { path: string }[] }[];
	const files = pack.files.map((f) => f.path);
	// The server, and browser mode's host process and page.
	const needed = ["package.json", "dist/index.js", "dist/host.js", "dist/web/index.html"];
	const allowed = (f: string) => [...needed, "README.md", "LICENSE"].includes(f) || f.startsWith("dist/web/assets/");
	return [
		...(pack.id === `@roadraven/mcp@${version}` ? [] : [`the tarball is ${pack.id}, not @roadraven/mcp@${version}`]),
		...needed.filter((f) => !files.includes(f)).map((f) => `the tarball has no ${f}`),
		...files.filter((f) => !allowed(f)).map((f) => `the tarball has an unexpected file: ${f}`),
	];
}

interface ServerJson {
	name: string;
	title: string;
	description: string;
	version: string;
	packages: { identifier: string; version: string }[];
}

/**
 * The limits of the MCP Registry's 2025-12-11 server.schema.json that this
 * server.json can break, plus the lockstep with the npm package. Only for a
 * rehearsal on a machine without `mcp-publisher validate`.
 */
export function serverJsonProblems(server: ServerJson, npm: { name: string; mcpName: string }, version: string): string[] {
	const rules: [boolean, string][] = [
		[/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/.test(server.name), `name is not <namespace>/<name>: ${server.name}`],
		[server.name === npm.mcpName, `name ${server.name} is not package.json's mcpName ${npm.mcpName}`],
		[inRange(server.title, 100), "title must have 1 to 100 characters"],
		[inRange(server.description, 100), "description must have 1 to 100 characters"],
		[server.version === version, `version is ${server.version}, not ${version}`],
		[server.packages.every((p) => p.identifier === npm.name && p.version === version), `packages must be ${npm.name} at ${version}`],
	];
	return rules.filter(([ok]) => !ok).map(([, problem]) => problem);
}

const inRange = (text: string, max: number) => text.length >= 1 && text.length <= max;
