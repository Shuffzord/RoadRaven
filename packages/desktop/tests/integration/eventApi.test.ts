// Phase 4 Wave 1 — real integration tests for Plan 04-02 Task 5.
// Sources: PLUG-01, PLUG-03, PLUG-06 in 04-CONTEXT.md, §7.2 in 04-RESEARCH.md.

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CoalescedUpdate } from "../../src/bun/eventCoalescer";
import { startEventServer } from "../../src/bun/eventServer";

const NO_OP = {
	appVersion: "0.8.0",
	// v0.8: StartOptions now requires isWizardCopyCurrent (consulted on each
	// version mismatch to pick the remedy).
	isWizardCopyCurrent: () => false,
	onFlush: () => {
		/* noop */
	},
	onEvent: () => {
		/* noop */
	},
	onError: () => {
		/* noop */
	},
	onConnectionChange: () => {
		/* noop */
	},
	// Phase 6 Plan 06-02: StartOptions now requires onAgentRequest. Integration
	// tests here exercise event-frame routing only; agent-request routing is
	// covered separately by Plan 06-03's tests.
	onAgentRequest: () => {
		/* noop */
	},
};

describe("Event API integration", () => {
	const handles: Array<{ stop(): Promise<void> }> = [];

	afterEach(async () => {
		await Promise.all(handles.splice(0).map((h) => h.stop()));
	});

	it("routes events within 100ms", async () => {
		const flushes: CoalescedUpdate[][] = [];
		const result = await startEventServer({
			...NO_OP,
			requestedPort: 0,
			isUserSpecified: true,
			onFlush: (updates) => flushes.push(updates),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		handles.push(result.handle);

		// Set up allowlist so events pass classification
		result.handle.setAllowlist(["node-a", "node-b"], ["done", "in-progress"]);

		const ws = new WebSocket(`ws://127.0.0.1:${result.handle.port}`);
		await new Promise<void>((r) => ws.addEventListener("open", () => r()));

		ws.send(JSON.stringify({ type: "hello", source: "integration-test" }));
		// Send 2 events for the SAME nodeId — coalescer should LWW them into 1 update
		ws.send(JSON.stringify({ nodeId: "node-a", status: "in-progress" }));
		ws.send(JSON.stringify({ nodeId: "node-a", status: "done" }));

		// Wait up to 150ms (100ms debounce + 50ms integration slack)
		await new Promise((r) => setTimeout(r, 150));
		ws.close();

		// Should have received at least 1 flush
		expect(flushes.length).toBeGreaterThanOrEqual(1);
		// The last-write-wins: node-a should be "done"
		const allUpdates = flushes.flat();
		const nodeAUpdate = allUpdates.find((u) => u.nodeId === "node-a");
		expect(nodeAUpdate).toBeDefined();
		expect(nodeAUpdate?.status).toBe("done");
	}, 5000);

	it("resolves a category name before classifying, logging and showing the event", async () => {
		const flushes: CoalescedUpdate[][] = [];
		const shown: Array<{ status: string; _error?: string }> = [];
		const errors: Array<{ type: string; detail?: string }> = [];
		const result = await startEventServer({
			...NO_OP,
			requestedPort: 0,
			isUserSpecified: true,
			onFlush: (updates) => flushes.push(updates),
			onEvent: (event) => shown.push(event),
			onError: (err) => errors.push(err),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		handles.push(result.handle);
		const sidecar = join(
			mkdtempSync(join(tmpdir(), "rr-alias-")),
			"x.events.jsonl",
		);
		result.handle.setSidecarPath(sidecar);
		result.handle.setAllowlist(["node-a"], ["building", "completed"], {
			active: "building",
		});

		const ws = new WebSocket(`ws://127.0.0.1:${result.handle.port}`);
		await new Promise<void>((r) => ws.addEventListener("open", () => r()));
		ws.send(JSON.stringify({ nodeId: "node-a", status: "active" }));
		ws.send(JSON.stringify({ nodeId: "node-a", status: "nope" }));
		await new Promise((r) => setTimeout(r, 150));
		ws.close();

		expect(flushes.flat().map((u) => u.status)).toEqual(["building"]);
		// Order between the two frames is not asserted: the server awaits each
		// frame's sidecar append before onEvent, and Bun runs the two message
		// handlers concurrently, so whichever append finishes first is shown and
		// logged first (behaviour that predates category names).
		expect(shown.map((e) => e.status).sort()).toEqual(["building", "nope"]);
		const lines = readFileSync(sidecar, "utf8").trim().split("\n");
		expect(lines.map((l) => JSON.parse(l).status).sort()).toEqual([
			"building",
			"nope",
		]);
		expect(errors).toEqual([
			{
				type: "invalid_status",
				source: "unknown",
				detail: "nope|building, completed",
			},
		]);
	}, 5000);

	it("producer disconnect emits one info toast per source", async () => {
		const errors: Array<{ type: string; source: string }> = [];
		const result = await startEventServer({
			...NO_OP,
			requestedPort: 0,
			isUserSpecified: true,
			onError: (err) => errors.push(err),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		handles.push(result.handle);

		const ws = new WebSocket(`ws://127.0.0.1:${result.handle.port}`);
		await new Promise<void>((r) => ws.addEventListener("open", () => r()));
		ws.send(JSON.stringify({ type: "hello", source: "producer-1" }));
		await new Promise((r) => setTimeout(r, 30));
		// Abnormal close (no close frame) — just terminate
		ws.close();
		await new Promise((r) => setTimeout(r, 100));

		const disconnectErrors = errors.filter((e) => e.type === "disconnect");
		expect(disconnectErrors).toHaveLength(1);
		expect(disconnectErrors[0].source).toBe("producer-1");
	}, 5000);

	it("pushEventApiError fires onError for malformed event (I-09)", async () => {
		const errors: Array<{ type: string; source: string; detail?: string }> = [];
		const result = await startEventServer({
			...NO_OP,
			requestedPort: 0,
			isUserSpecified: true,
			onError: (err) => errors.push(err),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		handles.push(result.handle);

		const ws = new WebSocket(`ws://127.0.0.1:${result.handle.port}`);
		await new Promise<void>((r) => ws.addEventListener("open", () => r()));
		ws.send("not valid json at all");
		await new Promise((r) => setTimeout(r, 100));
		ws.close();
		await new Promise((r) => setTimeout(r, 50));

		const malformedErrors = errors.filter((e) => e.type === "malformed");
		expect(malformedErrors).toHaveLength(1);
		expect(malformedErrors[0].detail).toBeDefined();
	}, 5000);

	it("connectedCount increments on connect and decrements on disconnect (I-09)", async () => {
		const counts: number[] = [];
		const result = await startEventServer({
			...NO_OP,
			requestedPort: 0,
			isUserSpecified: true,
			onConnectionChange: (count) => counts.push(count),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		handles.push(result.handle);

		const ws = new WebSocket(`ws://127.0.0.1:${result.handle.port}`);
		await new Promise<void>((r) => ws.addEventListener("open", () => r()));
		await new Promise((r) => setTimeout(r, 30));
		ws.close();
		await new Promise((r) => setTimeout(r, 100));

		// First call: count=1 (connect), second call: count=0 (disconnect)
		expect(counts[0]).toBe(1);
		expect(counts[counts.length - 1]).toBe(0);
	}, 5000);

	it("malformed event appears in events.jsonl with _error", async () => {
		const tempDir = mkdtempSync(join(tmpdir(), "eventapi-test-"));
		const sidecarPath = join(tempDir, "test.events.jsonl");

		const result = await startEventServer({
			...NO_OP,
			requestedPort: 0,
			isUserSpecified: true,
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		handles.push(result.handle);

		// Set the sidecar path so malformed events get logged
		result.handle.setSidecarPath(sidecarPath);

		const ws = new WebSocket(`ws://127.0.0.1:${result.handle.port}`);
		await new Promise<void>((r) => ws.addEventListener("open", () => r()));

		// Send a malformed JSON payload
		ws.send("{ broken json");
		await new Promise((r) => setTimeout(r, 100));
		ws.close();
		await new Promise((r) => setTimeout(r, 50));

		// Read the sidecar file
		const raw = readFileSync(sidecarPath, "utf-8").trim();
		expect(raw.length).toBeGreaterThan(0);
		const line = JSON.parse(raw.split("\n")[0]);
		expect(line._error).toBe("malformed");
		expect(line.nodeId).toBe("__malformed__");
	}, 5000);
});
