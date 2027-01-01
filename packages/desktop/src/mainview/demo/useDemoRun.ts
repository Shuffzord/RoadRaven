import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { parentIds } from "../lib/collapseTree";
import {
	LOGO_FX_EVENT,
	type LogoFxRequest,
	type LogoFxVariant,
} from "../lib/logoFx/constants";
import { handleAgentRequest } from "../rpc/agentRpcHandler";
import { useFileViewStore } from "../store/fileViewStore";
import { useRoadmapStore } from "../store/roadmapStore";
import { type Camera, shotCamera, WIDE } from "./camera";
import { openCheckDesk } from "./checkDesk";
import { type DemoRun, playDemo } from "./player";
import {
	DEMO_STEPS,
	type DemoFold,
	type DemoLine,
	demoRoadmap,
} from "./script";

/** `cut` jumps instead of moving: a restart must be wide before its first fit. */
export interface DemoCamera {
	at: Camera;
	cut: boolean;
}

const requestFx = (variant: LogoFxVariant): void => {
	const detail: LogoFxRequest = { variant };
	window.dispatchEvent(new CustomEvent(LOGO_FX_EVENT, { detail }));
};

const roadmapNodes = () => useRoadmapStore.getState().schema?.nodes ?? [];

/**
 * The canvas menu's "Collapse all" and "Expand all", or a click on each
 * card's chevron.
 */
const foldView = (fold: DemoFold): void => {
	const view = useFileViewStore.getState();
	if (fold === "all") {
		view.collapseAll(parentIds(roadmapNodes()));
	} else if (fold === "none") {
		view.expandAll();
	} else {
		fold.forEach((id) => {
			view.toggleCollapsed(id);
		});
	}
};

/**
 * Loads the roadmap the run starts from, unfolded, with the lone goal near
 * the middle at full zoom until the script's first step fits it exactly.
 */
export const loadDemo = (): void => {
	const store = useRoadmapStore.getState();
	openCheckDesk();
	store.loadSchema(demoRoadmap(), null);
	useFileViewStore.getState().expandAll();
	store.setViewport({ x: window.innerWidth / 2, y: window.innerHeight / 2 }, 1);
};

/**
 * Plays the script on the roadmap store, once on mount and again on `play`.
 * `lens` is the element the camera transforms.
 */
export function useDemoRun(lens: RefObject<HTMLElement | null>) {
	const [line, setLine] = useState<DemoLine | null>(null);
	const [camera, setCamera] = useState<DemoCamera>({ at: WIDE, cut: true });
	const [isRunning, setIsRunning] = useState(false);
	const [isPaused, setIsPaused] = useState(false);
	const [speed, setSpeed] = useState(1);
	const run = useRef<DemoRun | null>(null);
	// Read by the player every tick, so the controls act on a run in progress.
	const rate = useRef(1);

	useEffect(() => {
		rate.current = isPaused ? 0 : speed;
	}, [isPaused, speed]);

	const play = useCallback(() => {
		run.current?.stop();
		loadDemo();
		const next = playDemo(DEMO_STEPS, {
			apply: (call) => handleAgentRequest(call.tool, call.args),
			onSay: setLine,
			onFx: requestFx,
			onFold: foldView,
			onShot: (shot) =>
				setCamera({ at: shotCamera(lens.current, shot), cut: false }),
			// A hidden tab holds the run, so it plays when someone is looking.
			rate: () => (document.hidden ? 0 : rate.current),
		});
		run.current = next;
		setLine(null);
		setCamera({ at: WIDE, cut: true });
		setIsRunning(true);
		setIsPaused(false);
		void next.finished.then(() => {
			if (run.current === next) setIsRunning(false);
		});
	}, [lens]);

	// Plays once on load; a page that goes away stops its run.
	useEffect(() => {
		play();
		return () => run.current?.stop();
	}, [play]);

	// The app pans to a card that is opened, and measures wrong in a close-up.
	const opened = useRoadmapStore((s) => s.selectedNodeId);
	useEffect(() => {
		if (opened) setCamera({ at: WIDE, cut: true });
	}, [opened]);

	const togglePause = useCallback(() => setIsPaused((p) => !p), []);

	return {
		line,
		camera,
		isRunning,
		isPaused,
		speed,
		setSpeed,
		play,
		togglePause,
	};
}
