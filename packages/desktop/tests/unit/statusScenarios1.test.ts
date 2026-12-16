// st-verify scenario 1: a roadmap saved by the previous version opens
// identical. Loading writes nothing, and saving the loaded roadmap unchanged
// gives the same bytes. Real files: samples/ and tests/fixtures, copied to a
// temp folder (read-only use of the originals).
import {
	cpSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/bun/backups", () => ({
	writeLoadBackup: vi.fn(() => "/tmp/ignored.bak.json"),
}));
vi.mock("../../src/bun/settings", () => ({
	addRecentFile: vi.fn(),
}));
vi.mock("../../src/bun/fileWatcher", () => ({
	watchFile: vi.fn(),
	stopAllWatchers: vi.fn(),
	markSelfWrite: vi.fn(),
}));
vi.mock("../../src/bun/rpc/dialogRpc", () => ({
	pickSaveFilePath: vi.fn(async () => null),
}));
vi.mock("../../src/bun/atomicWrite", () => ({
	atomicWrite: vi.fn(async () => undefined),
}));

import { atomicWrite } from "../../src/bun/atomicWrite";
import { resetRefMap } from "../../src/bun/refMap";
import { createFileRpcHandlers } from "../../src/bun/rpc/fileRpc";
import { __resetSaveFileModuleForTests as resetSaveFile } from "../../src/bun/saveFile";

const SOURCES = {
	samples: join(__dirname, "../../../../samples"),
	fixtures: join(__dirname, "../fixtures"),
};

// A roadmap file: .json, not a backup, and not one with `$ref` nodes
// (loadFile refuses those by design, see tests/unit/bun/fileRpc.test.ts).
const isRoadmap = (dir: string, name: string) =>
	name.endsWith(".json") &&
	!name.includes(".bak") &&
	!readFileSync(join(dir, name), "utf-8").includes('"$ref"');

// Files known to be saved by the previous app version (a real roadmap the
// owner works in, say), given by path for a one-off run; they must save byte
// for byte. Read only: each is copied to the temp folder first.
const SAVED_BY_APP = (process.env.ST_VERIFY_SAVED_BY_APP ?? "")
	.split(";")
	.filter(Boolean);

const FILES = [
	...Object.entries(SOURCES).flatMap(([set, dir]) =>
		readdirSync(dir)
			.filter((name) => isRoadmap(dir, name))
			.map((name) => [`${set}/${name}`, set, name] as const),
	),
	...SAVED_BY_APP.map(
		(path) =>
			[
				`saved-by-app/${basename(path)}`,
				"saved-by-app",
				basename(path),
			] as const,
	),
];

function makeCtx() {
	const mainWindow = {
		webview: {
			rpc: { send: { pushOwnershipMap: vi.fn(), pushEventLog: vi.fn() } },
		},
	};
	return {
		getMainWindow: () => mainWindow as never,
		getEventServerHandle: () => ({ setSidecarPath: vi.fn() }) as never,
	};
}

let tmp: string;

// The written bytes of the roadmap file itself (a save may also write parts).
async function saveOnce(
	handlers: ReturnType<typeof createFileRpcHandlers>,
	schema: unknown,
	filePath: string,
): Promise<string> {
	vi.mocked(atomicWrite).mockClear();
	await handlers.saveFile({ schema: schema as never, filePath });
	const written = vi
		.mocked(atomicWrite)
		.mock.calls.find(([p]) => p === filePath)?.[1];
	if (typeof written !== "string") throw new Error("save wrote nothing");
	await writeFile(filePath, written);
	return written;
}

beforeAll(() => {
	tmp = mkdtempSync(join(tmpdir(), "rr-st-verify-"));
	for (const [set, dir] of Object.entries(SOURCES))
		cpSync(dir, join(tmp, set), { recursive: true });
	for (const path of SAVED_BY_APP)
		cpSync(path, join(tmp, "saved-by-app", basename(path)));
});

afterAll(() => {
	rmSync(tmp, { recursive: true, force: true });
});

describe("scenario 1: a roadmap saved by the previous version opens identical", () => {
	it("finds real files to check", () => {
		expect(FILES.length).toBeGreaterThan(5);
	});

	it.each(FILES)("%s", async (_label, set, name) => {
		resetSaveFile();
		resetRefMap();
		vi.mocked(atomicWrite).mockClear();
		const filePath = join(tmp, set, name);
		const before = readFileSync(filePath, "utf-8");

		const handlers = createFileRpcHandlers(makeCtx());
		const loaded = await handlers.loadFile({ path: filePath });
		if (!loaded.data)
			throw new Error(`did not open: ${JSON.stringify(loaded).slice(0, 300)}`);
		// Opening rewrites nothing.
		expect(atomicWrite).not.toHaveBeenCalled();
		expect(readFileSync(filePath, "utf-8")).toBe(before);

		// Saving it unchanged keeps every value: no status, statusConfig or
		// category is added, dropped or rewritten. Some samples were written
		// by hand or by apps older than the canonical writer, so key order
		// may differ from the file; the content may not.
		const written = await saveOnce(handlers, loaded.data, filePath);
		expect(JSON.parse(written)).toEqual(JSON.parse(before));

		// A file this version wrote opens and saves byte for byte.
		const again = await handlers.loadFile({ path: filePath });
		if (!again.data) throw new Error("re-saved file did not open");
		expect(await saveOnce(handlers, again.data, filePath)).toBe(written);
		if (set === "saved-by-app") expect(written).toBe(before);
	});
});
