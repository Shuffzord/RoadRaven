import type {
	HudAgent,
	HudError,
	HudMotion,
	HudPalette,
	HudRefresh,
	HudSent,
	HudSnapshot,
	HudUatNotes,
} from "../hooks/core/types";

declare module "claude-code" {
	interface PluginState {
		"roadraven-hud": {
			agents: Record<string, HudAgent>;
			owners: Record<string, string>;
			activity: Record<string, string>;
			snapshot: HudSnapshot;
			error: HudError | null;
			startedAt: number;
			palette: HudPalette;
			decisions: Record<string, "pass" | "fail">;
			note: string;
			itemNotes: Record<string, string>;
			showBacklog: boolean;
			seenUat: string[];
			openNotes: Record<string, true>;
			sent: HudSent | null;
			roadmapPath: string;
			isSending: boolean;
			confirmRun: string;
			runNotes: string;
			starting: Record<string, true>;
			autoOpened: boolean;
			offlineSince: number;
			lastTry: number;
			uatNotes: HudUatNotes;
			refreshing: HudRefresh;
			seenRevision: string;
			motion: HudMotion;
		};
	}
}
