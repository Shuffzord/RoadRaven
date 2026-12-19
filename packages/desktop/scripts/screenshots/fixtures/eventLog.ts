import type { SceneEvent } from "../scenes";

/**
 * What the event log drawer shows in the `rr-events` scene: the 0.8.6 phases
 * of `roadraven-08.json` as Claude Code and GitHub Actions reported them,
 * oldest first. Each status matches the node's final status in the fixture.
 */
export const RR_086_EVENTS: readonly SceneEvent[] = [
	{
		node: "scene-runner",
		status: "completed",
		source: "github-actions",
		agoSec: 840,
		meta: { workflow: "ci", run: 2841, conclusion: "success" },
	},
	{
		node: "quality",
		status: "in-progress",
		source: "claude-code",
		agoSec: 780,
		meta: { tool: "updateNodeStatus", agent: "phase-2" },
	},
	{
		node: "quality",
		status: "completed",
		source: "claude-code",
		agoSec: 700,
		meta: { tool: "updateNodeStatus", agent: "phase-2" },
	},
	{
		node: "gallery",
		status: "in-progress",
		source: "claude-code",
		agoSec: 640,
		meta: { tool: "updateNodeStatus", agent: "phase-3" },
	},
	{
		node: "gallery",
		status: "completed",
		source: "claude-code",
		agoSec: 545,
		meta: { tool: "updateNodeNotes", mode: "append" },
	},
	{
		node: "promo",
		status: "in-progress",
		source: "claude-code",
		agoSec: 480,
		meta: { tool: "updateNodeStatus", agent: "phase-4" },
	},
	{
		node: "promo",
		status: "completed",
		source: "github-actions",
		agoSec: 370,
		meta: { workflow: "ci", run: 2853, conclusion: "success" },
	},
	{
		node: "curate",
		status: "in-progress",
		source: "claude-code",
		agoSec: 300,
		meta: { tool: "updateNodeStatus", agent: "phase-5" },
	},
	{
		node: "curate",
		status: "in-progress",
		source: "claude-code",
		agoSec: 170,
		meta: { tool: "updateNodeNotes", mode: "append" },
	},
	{
		node: "release-0-8-6",
		status: "not-started",
		source: "github-actions",
		agoSec: 75,
		meta: { workflow: "release", run: 2860, conclusion: "queued" },
	},
	{
		node: "curate",
		status: "in-progress",
		source: "claude-code",
		agoSec: 20,
		meta: { tool: "updateNodeMetadata", patch: "screenshots=4" },
	},
];
