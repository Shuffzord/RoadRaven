// scripts/sync-hud-core.ts
// plugins/roadraven-hud/hooks/core/*.ts are generated copies of packages/hud-core/src/*.ts: an
// installed Claude Code plugin is only its own folder, so the mod cannot import the workspace
// package. Run `bun scripts/sync-hud-core.ts` after changing hud-core;
// tests/release/hud-core-sync.test.ts fails when the two folders drift.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const src = join(import.meta.dir, "../packages/hud-core/src");
const dest = join(import.meta.dir, "../plugins/roadraven-hud/hooks/core");

const header = (f: string) =>
	`// GENERATED from packages/hud-core/src/${f} by scripts/sync-hud-core.ts — do not edit.\n`;

mkdirSync(dest, { recursive: true });
const wanted = readdirSync(src).filter((f) => f.endsWith(".ts"));
for (const f of wanted)
	writeFileSync(join(dest, f), header(f) + readFileSync(join(src, f), "utf8"));
for (const f of readdirSync(dest)) if (!wanted.includes(f)) rmSync(join(dest, f), { recursive: true });
console.log(`Synced ${wanted.length} modules to plugins/roadraven-hud/hooks/core`);
