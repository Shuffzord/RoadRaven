// Phase 4 Wave 1 — dedicated EADDRINUSE regression test (I-04 coverage).
// Uses a real bound port to exercise both sync-throw and async-surface paths.
// Sources: I-04 in 04-RESEARCH.md, D-01, D-02 in 04-CONTEXT.md.

import type { Server } from "bun";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	PORT_FALLBACK_RANGE,
	startEventServer,
} from "../../../src/bun/eventServer";

describe("eventServer EADDRINUSE regression (I-04)", () => {
	let blockingServer: Server<undefined>;
	// Port the OS hands the blocker, so two test runs at once (or any other
	// process) never fight over a fixed port.
	let blockedPort: number;
	let eventHandle: Awaited<ReturnType<typeof startEventServer>> | null = null;

	beforeAll(() => {
		// Occupy TEST_PORT via a plain Bun.serve — this forces startEventServer to
		// see EADDRINUSE. Works for both sync-throw (current Bun behavior) and
		// async-surface modes (covered by the implementation's belt-and-braces
		// try/catch + error handler).
		blockingServer = Bun.serve({
			port: 0,
			fetch: () => new Response("blocker"),
		});
		// port is set synchronously once Bun.serve() has bound.
		blockedPort = blockingServer.port!;
	});

	afterAll(async () => {
		blockingServer.stop(true);
		if (eventHandle?.ok) await eventHandle.handle.stop();
	});

	it("falls back to a port in X+1..X+9 when port X is bound by a fixture (isUserSpecified=false)", async () => {
		eventHandle = await startEventServer({
			requestedPort: blockedPort,
			isUserSpecified: false,
			appVersion: "0.8.0",
			// v0.8: StartOptions now requires isWizardCopyCurrent (consulted on
			// each version mismatch to pick the remedy).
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
			onAgentRequest: () => {
				/* Phase 6 Plan 06-02: required by StartOptions; not exercised here. */
			},
		});
		expect(eventHandle.ok).toBe(true);
		if (eventHandle.ok) {
			// X+1 is the first candidate, but an OS-assigned X does not promise
			// that X+1 is free, so any port in the fallback range counts.
			expect(eventHandle.handle.port).toBeGreaterThan(blockedPort);
			expect(eventHandle.handle.port).toBeLessThan(
				blockedPort + PORT_FALLBACK_RANGE,
			);
		}
	});

	it("returns in_use error when user-specified port X is bound (no fallback — D-02)", async () => {
		const result = await startEventServer({
			requestedPort: blockedPort,
			isUserSpecified: true,
			appVersion: "0.8.0",
			// v0.8: StartOptions now requires isWizardCopyCurrent (consulted on
			// each version mismatch to pick the remedy).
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
			onAgentRequest: () => {
				/* Phase 6 Plan 06-02: required by StartOptions; not exercised here. */
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toBe("in_use");
			expect(result.attempted).toEqual([blockedPort]);
		}
	});

	it("PORT_FALLBACK_RANGE covers +0..+9 (10 candidates)", () => {
		expect(PORT_FALLBACK_RANGE).toBe(10);
	});
});
