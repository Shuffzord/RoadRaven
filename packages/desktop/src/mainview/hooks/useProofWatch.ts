import { useEffect } from "react";
import { refreshProof } from "../lib/checks";
import { noteLateStarts } from "../lib/proofGate";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";

/** A commit made outside the app shows up within this time. */
const IDLE_MS = 5000;
const RUNNING_MS = 1000;
const AFTER_EDIT_MS = 200;

/** Keeps proofStore current: after edits, while a check runs, and with git. */
export function useProofWatch(): void {
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let stopped = false;
		let looks = 0;
		const schedule = (ms: number) => {
			clearTimeout(timer);
			timer = setTimeout(async () => {
				timer = undefined;
				const look = ++looks;
				await noteLateStarts();
				const states = await refreshProof();
				const running = states.some((s) => s.state === "running");
				// An edit during the look has set its own, which is sooner, and only
				// the latest look knows whether a check still runs.
				if (!stopped && timer === undefined && look === looks)
					schedule(running ? RUNNING_MS : IDLE_MS);
			}, ms);
		};
		schedule(0);
		const unsubscribe = useRoadmapStore.subscribe((now, before) => {
			// The results are about the roadmap that was open until now.
			if (now.filePath !== before.filePath)
				useProofStore.setState({ states: {}, bareDone: {} });
			if (now.agentRevision !== before.agentRevision) schedule(AFTER_EDIT_MS);
		});
		return () => {
			stopped = true;
			clearTimeout(timer);
			unsubscribe();
		};
	}, []);
}
