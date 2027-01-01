import { useEffect } from "react";
import { useRoadmapStore } from "../store/roadmapStore";

// Plan 04-03: 1Hz tick for live-pulse selector re-evaluation (D-14/D-15).
// bumpLiveTick increments liveTick in roadmapStore; useIsNodeLive selectors
// subscribe to liveTick so they re-evaluate every second without touching dataKey.
export function useLiveTick(): void {
	useEffect(() => {
		const t = setInterval(() => {
			useRoadmapStore.getState().bumpLiveTick();
		}, 1000);
		return () => clearInterval(t);
	}, []);
}
