// What the main process says about the open roadmap's node checks
// (docs/node-proof.md). Refreshed by hooks/useProofWatch.ts.
import { create } from "zustand";
import type {
	ApprovalQuestion,
	CheckState,
} from "../../../../../shared/checks";

/** A move to done the user made on a node whose checks have not passed. */
export interface UnprovenMove {
	nodeId: string;
	status: string;
	blockers: CheckState[];
}

/** What a done node without a check of its own has to say for itself. */
export type BareDone = "unchecked" | "unproven";

/** The question ApprovalDialog shows, and where its answer goes. */
interface Asking {
	question: ApprovalQuestion;
	answer: (yes: boolean) => void;
}

interface ProofState {
	/** By node id; only nodes with a check of their own. */
	states: Record<string, CheckState>;
	/** By node id; done nodes that no check, or no passing one, vouches for. */
	bareDone: Record<string, BareDone>;
	asking: Asking | null;
	/** Waiting for the user's word in UnprovenDialog. */
	pending: UnprovenMove | null;
	setPending: (pending: UnprovenMove | null) => void;
}

export const useProofStore = create<ProofState>((set) => ({
	states: {},
	bareDone: {},
	asking: null,
	pending: null,
	setPending: (pending) => set({ pending }),
}));
