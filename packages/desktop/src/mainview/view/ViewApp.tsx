import { Component, type ReactNode, useEffect, useState } from "react";
import ravenLogo from "../assets/raven-logo.svg";
import { Canvas } from "../components/Canvas";
import { dialogSecondaryButtonStyle } from "../components/dialogStyles";
import { SidePanel } from "../components/SidePanel";
import { downloadJson } from "../share/download";
import { useFileViewStore } from "../store/fileViewStore";
import { useRoadmapStore } from "../store/roadmapStore";
import {
	AboutPanel,
	DEMO,
	DemoButton,
	MadeWith,
	OutLink,
	PROJECT,
	useFocusAfterClose,
	WHAT_IT_IS,
} from "./AboutPanel";
import { limitsOf, type Opened } from "./openShared";
import { changeAndFit, openToReadable } from "./readable";

const LOGO_MASK = `url(${ravenLogo}) center / contain no-repeat`;

const small = {
	padding: "6px 10px",
	fontSize: 12,
	whiteSpace: "nowrap",
} as const;

function Logo() {
	return (
		<div
			aria-hidden="true"
			className="w-[35px] h-[35px] shrink-0 bg-rv-accent"
			style={{ mask: LOGO_MASK, WebkitMask: LOGO_MASK }}
		/>
	);
}

function DownloadButton({ roadmap }: { roadmap: unknown }) {
	const json = () => `${JSON.stringify(roadmap, null, "\t")}\n`;
	return (
		<button
			type="button"
			onClick={() => downloadJson(json(), "roadmap.json")}
			style={{ ...dialogSecondaryButtonStyle, ...small }}
		>
			Download this roadmap
		</button>
	);
}

/** A page with a few words: nothing to show yet, or the reason why not. */
export function MessagePage(props: {
	title: string;
	text?: string;
	children?: ReactNode;
}) {
	const { title, text } = props;
	return (
		<main className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center bg-rv-bg-base">
			<Logo />
			<h1 className="text-[18px] font-semibold text-rv-text-primary">
				{title}
			</h1>
			{text && (
				<p
					role="alert"
					className="max-w-[520px] text-[14px] leading-[1.6] text-rv-text-secondary [overflow-wrap:anywhere]"
				>
					{text}
				</p>
			)}
			{props.children}
			<p className="text-[13px] text-rv-text-secondary">
				RoadRaven is {WHAT_IT_IS}. <OutLink to={PROJECT}>What it is</OutLink>
				{" · "}
				<OutLink to={DEMO}>See a demo</OutLink>
			</p>
		</main>
	);
}

/** A roadmap that breaks the canvas still ends in words, not a blank page. */
export class NeverBlank extends Component<
	{ children: ReactNode },
	{ failed: boolean }
> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<MessagePage
				title="This roadmap cannot be shown"
				text="Something in it stopped the page. Ask the sender for the file and open it in RoadRaven."
			/>
		);
	}
}

/**
 * Beside the canvas menu, which a finger does not find. In the top left corner
 * there is no card: the root is in the middle of its side in both layouts.
 */
function CanvasButtons() {
	const isFolded = useFileViewStore((s) => s.collapsedIds.size > 0);
	const expandAll = useFileViewStore((s) => s.expandAll);
	const layout = useRoadmapStore((s) => s.layoutOrientation);
	const setLayout = useRoadmapStore((s) => s.setLayout);
	const isDown = layout === "TB";
	return (
		<div className="[grid-area:canvas] self-start justify-self-start flex gap-2 m-3 z-10">
			{isFolded && (
				<button
					type="button"
					onClick={() => changeAndFit(expandAll)}
					style={{ ...dialogSecondaryButtonStyle, ...small }}
				>
					Open all cards
				</button>
			)}
			<button
				type="button"
				onClick={() => changeAndFit(() => setLayout(isDown ? "LR" : "TB"))}
				style={{ ...dialogSecondaryButtonStyle, ...small }}
			>
				{isDown ? "Left to right" : "Top to bottom"}
			</button>
		</div>
	);
}

/** Somebody's roadmap on the real canvas, to look at. */
export function ViewApp({ opened }: { opened: Opened }) {
	const selectedNodeId = useRoadmapStore((s) => s.selectedNodeId);
	const setSelectedNode = useRoadmapStore((s) => s.setSelectedNode);
	const fitView = useRoadmapStore((s) => s.fitView);
	const [isAboutOpen, setIsAboutOpen] = useState(true);
	const aboutButton = useFocusAfterClose(isAboutOpen);
	const [limits, setLimits] = useState(() => limitsOf(opened));
	const { title, nodes } = opened.roadmap;

	// The cards are measured for the fit, so it waits until they are there.
	useEffect(() => {
		const frame = requestAnimationFrame(() => {
			const levels = openToReadable(nodes);
			if (levels)
				setLimits((all) => [
					...all,
					`The first ${levels} levels are open, as many as can be read at once. The number on a card opens what is under it.`,
				]);
		});
		return () => cancelAnimationFrame(frame);
	}, [nodes]);

	return (
		<div
			id="app"
			className="h-screen w-screen bg-rv-bg-base"
			data-card-open={selectedNodeId ? "" : undefined}
		>
			<header className="[grid-area:topbar] min-w-0 flex items-center h-[50px] bg-rv-bg-toolbar border-b border-rv-border px-3 gap-2 z-[100]">
				<Logo />
				<h1
					title={title}
					className="min-w-0 truncate text-[14px] font-semibold text-rv-text-primary"
				>
					{title}
				</h1>
				<span className="max-lg:hidden shrink-0 text-[12px] text-rv-text-secondary">
					Shared from RoadRaven, {WHAT_IT_IS}
				</span>
				<span className="flex-1" />
				<button
					ref={aboutButton}
					type="button"
					aria-expanded={isAboutOpen}
					aria-controls="about-view"
					onClick={() => setIsAboutOpen((open) => !open)}
					style={{ ...dialogSecondaryButtonStyle, ...small }}
				>
					About<span className="max-sm:hidden"> this view</span>
				</button>
				<button
					type="button"
					onClick={() => fitView()}
					style={{ ...dialogSecondaryButtonStyle, ...small }}
				>
					Fit
				</button>
				<span className="contents max-sm:hidden">
					<DownloadButton roadmap={opened.roadmap} />
				</span>
				<span className="contents max-md:hidden">
					<DemoButton />
				</span>
			</header>
			<Canvas />
			<CanvasButtons />
			<SidePanel
				isOpen={selectedNodeId !== null}
				onClose={() => setSelectedNode(null)}
			/>
			{isAboutOpen ? (
				<AboutPanel
					limits={limits}
					download={<DownloadButton roadmap={opened.roadmap} />}
					onClose={() => setIsAboutOpen(false)}
				/>
			) : (
				<MadeWith />
			)}
		</div>
	);
}
