import { type CSSProperties, useRef } from "react";
import ravenLogo from "../assets/raven-logo.svg";
import { Canvas } from "../components/Canvas";
import {
	dialogPrimaryButtonStyle,
	dialogSecondaryButtonStyle,
} from "../components/dialogStyles";
import { SidePanel } from "../components/SidePanel";
import { useLiveTick } from "../hooks/useLiveTick";
import { useProofWatch } from "../hooks/useProofWatch";
import { useRoadmapStore } from "../store/roadmapStore";
import { DEMO_LINK } from "./demoLink";
import type { DemoLine } from "./script";
import { type DemoCamera, useDemoRun } from "./useDemoRun";

const LOGO_MASK = `url(${ravenLogo}) center / contain no-repeat`;

const SPEEDS = [0.5, 1, 2] as const;

const speedStyle = (on: boolean): CSSProperties => ({
	...dialogSecondaryButtonStyle,
	padding: "8px 10px",
	border: `1px solid var(${on ? "--rv-accent" : "--rv-border"})`,
	color: `var(${on ? "--rv-accent" : "--rv-text-secondary"})`,
});

function SpeedButtons(props: { speed: number; onSpeed(speed: number): void }) {
	return (
		<fieldset aria-label="Speed" className="flex shrink-0 gap-1 max-sm:hidden">
			{SPEEDS.map((s) => (
				<button
					key={s}
					type="button"
					aria-pressed={props.speed === s}
					onClick={() => props.onSpeed(s)}
					style={speedStyle(props.speed === s)}
				>
					{s}×
				</button>
			))}
		</fieldset>
	);
}

function PauseButton(props: {
	isRunning: boolean;
	isPaused: boolean;
	onToggle(): void;
}) {
	return (
		<button
			type="button"
			disabled={!props.isRunning}
			onClick={props.onToggle}
			style={{
				...dialogSecondaryButtonStyle,
				opacity: props.isRunning ? 1 : 0.5,
			}}
		>
			{props.isPaused ? "Resume" : "Pause"}
		</button>
	);
}

/** The narration, on its own row so it never covers a card. */
export function Narration(props: { line: DemoLine | null; isOver: boolean }) {
	const { line, isOver } = props;
	return (
		<footer
			aria-live="polite"
			className="[grid-area:status] flex items-center justify-center gap-4 h-[72px] px-6 bg-rv-bg-toolbar border-t border-rv-border select-none"
		>
			<span className="shrink-0 text-[15px] font-semibold text-rv-accent">
				{line?.tag}
			</span>
			<span
				className={`min-w-0 text-[21px] font-medium leading-[1.25] text-rv-text-primary ${isOver ? "max-md:hidden" : ""}`}
			>
				{line?.text}
			</span>
			{isOver && (
				<a
					href={`../view/${DEMO_LINK}`}
					target="_blank"
					rel="noopener"
					className="shrink-0"
					style={dialogSecondaryButtonStyle}
				>
					Open this roadmap as a share link
				</a>
			)}
		</footer>
	);
}

/** The camera's layer: one grid cell named as the app's canvas expects. */
const LENS_STYLE: CSSProperties = {
	display: "grid",
	gridTemplate: '"canvas" minmax(0, 1fr) / minmax(0, 1fr)',
	transformOrigin: "0 0",
};

const LENS_MOVE =
	"transition-transform duration-700 ease-in-out motion-reduce:transition-none";

const lensProps = ({ at, cut }: DemoCamera) => ({
	className: cut ? "h-full w-full" : `h-full w-full ${LENS_MOVE}`,
	style: {
		...LENS_STYLE,
		transform: `translate(${at.x}px, ${at.y}px) scale(${at.k})`,
	},
});

/**
 * The showcase page: the app's own canvas and side panel, fed by a scripted
 * run instead of an agent. No file, no Event API, nothing is saved.
 */
export function DemoApp() {
	const selectedNodeId = useRoadmapStore((s) => s.selectedNodeId);
	const setSelectedNode = useRoadmapStore((s) => s.setSelectedNode);
	const lens = useRef<HTMLDivElement | null>(null);
	const demo = useDemoRun(lens);
	useProofWatch();
	// Card pulses and "last event Xs ago" follow it.
	useLiveTick();

	return (
		<div id="app" className="h-screen w-screen bg-rv-bg-base">
			<header className="[grid-area:topbar] flex items-center h-[50px] bg-rv-bg-toolbar border-b border-rv-border px-3 gap-3 z-[100] select-none">
				<div
					aria-hidden="true"
					className="w-[35px] h-[35px] shrink-0 bg-rv-accent"
					style={{ mask: LOGO_MASK, WebkitMask: LOGO_MASK }}
				/>
				<span className="text-[14px] font-semibold tracking-tight text-rv-text-primary shrink-0">
					RoadRaven demo
				</span>
				<span className="flex-1 min-w-0 truncate text-[11px] uppercase tracking-[0.05em] text-rv-text-tertiary">
					Scripted run on the real canvas, no agent connected
				</span>
				<SpeedButtons speed={demo.speed} onSpeed={demo.setSpeed} />
				<PauseButton
					isRunning={demo.isRunning}
					isPaused={demo.isPaused}
					onToggle={demo.togglePause}
				/>
				<button
					type="button"
					onClick={demo.play}
					style={dialogPrimaryButtonStyle}
				>
					{demo.isRunning ? "Restart" : "Replay"}
				</button>
			</header>
			<div className="[grid-area:canvas] relative min-w-0 min-h-0 overflow-hidden">
				<div ref={lens} {...lensProps(demo.camera)}>
					<Canvas />
				</div>
			</div>
			<SidePanel
				isOpen={selectedNodeId !== null}
				onClose={() => setSelectedNode(null)}
			/>
			<Narration
				line={demo.line}
				isOver={demo.line !== null && !demo.isRunning}
			/>
		</div>
	);
}
