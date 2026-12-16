// Statuses per roadmap (st-app): a file with a custom status loads, saves
// byte for byte, and its sidecar replay keeps the custom status; a new
// roadmap starts with the five-status set.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEW_ROADMAP_STATUS_CONFIG } from "../../../../../packages/core/src/statusCategory";

vi.mock("../../../src/bun/backups", () => ({
	writeLoadBackup: vi.fn(() => "/tmp/ignored.bak.json"),
}));
vi.mock("../../../src/bun/settings", () => ({
	addRecentFile: vi.fn(),
}));
vi.mock("../../../src/bun/fileWatcher", () => ({
	watchFile: vi.fn(),
	stopAllWatchers: vi.fn(),
	markSelfWrite: vi.fn(),
}));
vi.mock("../../../src/bun/rpc/dialogRpc", () => ({
	pickSaveFilePath: vi.fn(async () => null),
}));
vi.mock("../../../src/bun/atomicWrite", () => ({
	atomicWrite: vi.fn(async () => undefined),
}));

import { atomicWrite } from "../../../src/bun/atomicWrite";
import { resetRefMap } from "../../../src/bun/refMap";
import { createFileRpcHandlers } from "../../../src/bun/rpc/fileRpc";
import { __resetSaveFileModuleForTests as resetSaveFile } from "../../../src/bun/saveFile";

// Canonical form: what the app writes, so a save must give the same bytes.
const CUSTOM_FILE = `{
  "version": "1.0",
  "title": "Custom statuses",
  "statusConfig": [
    {
      "id": "todo",
      "label": "To do",
      "category": "open"
    },
    {
      "id": "review",
      "label": "In Review",
      "color": "#b48cff",
      "category": "active"
    },
    {
      "id": "shipped",
      "label": "Shipped",
      "category": "done"
    }
  ],
  "nodes": [
    {
      "id": "root",
      "title": "Root",
      "status": "review",
      "children": [
        {
          "id": "a",
          "title": "A",
          "status": "todo"
        },
        {
          "id": "b",
          "title": "B",
          "status": "todo"
        }
      ]
    }
  ]
}
`;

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

const sidecarLine = (nodeId: string, status: string) =>
	`${JSON.stringify({ t: "2026-12-16T08:00:00.000Z", nodeId, status, source: "test" })}\n`;

let dir: string;
let filePath: string;

beforeEach(() => {
	resetSaveFile();
	resetRefMap();
	dir = mkdtempSync(join(tmpdir(), "rr-statuses-"));
	filePath = join(dir, "custom.json");
	writeFileSync(filePath, CUSTOM_FILE);
});

afterEach(() => {
	vi.clearAllMocks();
	rmSync(dir, { recursive: true, force: true });
});

describe("fileRpc with statuses per roadmap", () => {
	it("loads a file with custom statuses and saves it byte for byte", async () => {
		const handlers = createFileRpcHandlers(makeCtx());
		const loaded = await handlers.loadFile({ path: filePath });
		if (!loaded.data) throw new Error("custom-status file failed to load");
		expect(loaded.data.nodes[0]?.status).toBe("review");

		await handlers.saveFile({ schema: loaded.data, filePath });
		expect(atomicWrite).toHaveBeenCalledTimes(1);
		expect(vi.mocked(atomicWrite).mock.calls[0][1]).toBe(CUSTOM_FILE);
	});

	it("sidecar replay keeps a custom status the roadmap declares", async () => {
		writeFileSync(`${filePath}.events.jsonl`, sidecarLine("a", "shipped"));
		const loaded = await createFileRpcHandlers(makeCtx()).loadFile({
			path: filePath,
		});
		expect(loaded.sidecarUpdates?.map((u) => [u.nodeId, u.status])).toEqual([
			["a", "shipped"],
		]);
	});

	it("sidecar replay drops a status the roadmap does not know", async () => {
		writeFileSync(
			`${filePath}.events.jsonl`,
			sidecarLine("a", "nonsense") + sidecarLine("b", "completed"),
		);
		const loaded = await createFileRpcHandlers(makeCtx()).loadFile({
			path: filePath,
		});
		// completed is one of the built-in four: known in every roadmap (load rule).
		expect(loaded.sidecarUpdates?.map((u) => [u.nodeId, u.status])).toEqual([
			["b", "completed"],
		]);
	});

	it("newFile starts with the five-status set and the default open status", async () => {
		const result = await createFileRpcHandlers(makeCtx()).newFile({});
		expect(result.data?.statusConfig).toEqual(NEW_ROADMAP_STATUS_CONFIG);
		expect(result.data?.nodes[0]?.status).toBe("not-started");
	});
});
