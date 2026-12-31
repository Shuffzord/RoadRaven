// What the main process says about the open roadmap's node checks
// (docs/node-proof.md). Refreshed by hooks/useProofWatch.ts.
import { create } from "zustand";
import type { CheckState } from "../../../../../shared/checks";

/** A move to done the user made on a node whose checks have not passed. */
export interface UnprovenMove {
	nodeId: string;
	status: string;
	blockers: CheckState[];
}

interface ProofState {
	/** By node id; only nodes with a check of their own. */
	states: Record<string, CheckState>;
	/** Done nodes no check and no person vouches for (core's uncheckedDone). */
	unchecked: ReadonlySet<string>;
	setStates: (states: CheckState[], unchecked: string[]) => void;
	/** Waiting for the user's word in UnprovenDialog. */
	pending: UnprovenMove | null;
	setPending: (pending: UnprovenMove | null) => void;
}

export const useProofStore = create<ProofState>((set) => ({
	states: {},
	unchecked: new Set(),
	setStates: (states, unchecked) =>
		set({
			states: Object.fromEntries(states.map((s) => [s.nodeId, s])),
			unchecked: new Set(unchecked),
		}),
	pending: null,
	setPending: (pending) => set({ pending }),
}));
