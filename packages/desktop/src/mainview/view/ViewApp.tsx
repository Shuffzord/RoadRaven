import { Component, type ReactNode, useEffect, useState } from "react";
import ravenLogo from "../assets/raven-logo.svg";
import { Canvas } from "../components/Canvas";
import {
	dialogPrimaryButtonStyle,
	dialogSecondaryButtonStyle,
} from "../components/dialogStyles";
import { SidePanel } from "../components/SidePanel";
import { useRoadmapStore } from "../store/roadmapStore";
import { AboutPanel, useFocusAfterClose } from "./AboutPanel";
import { limitsOf, type Opened } from "./openShared";

const LOGO_MASK = `url(${ravenLogo}) center / contain no-repeat`;
const HOME = "https://github.com/Shuffzord/RoadRaven";
const DEMO = "https://shuffzord.github.io/RoadRaven/demo/";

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

function download(roadmap: unknown): void {
	const file = new Blob([`${JSON.stringify(roadmap, null, "\t")}\n`], {
		type: "application/json",
	});
	const link = document.createElement("a");
	link.href = URL.createObjectURL(file);
	link.download = "roadmap.json";
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** A page with a few words: nothing to show yet, or the reason why not. */
export function MessagePage({ title, text }: { title: string; text?: string }) {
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
			<p className="text-[13px] text-rv-text-secondary">
				RoadRaven shows the work of AI coding agents as a live tree.{" "}
				<a className="text-rv-accent underline" href={HOME}>
					What it is
				</a>
				{" · "}
				<a className="text-rv-accent underline" href={DEMO}>
					See a demo
				</a>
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

/** Somebody's roadmap on the real canvas, to look at. */
export function ViewApp({ opened }: { opened: Opened }) {
	const selectedNodeId = useRoadmapStore((s) => s.selectedNodeId);
	const setSelectedNode = useRoadmapStore((s) => s.setSelectedNode);
	const fitView = useRoadmapStore((s) => s.fitView);
	const [isAboutOpen, setIsAboutOpen] = useState(true);
	const aboutButton = useFocusAfterClose(isAboutOpen);
	const [limits] = useState(() => limitsOf(opened));
	const { title } = opened.roadmap;

	// The cards are measured for the fit, so it waits for their first paint.
	useEffect(() => {
		const frame = requestAnimationFrame(() => fitView());
		return () => cancelAnimationFrame(frame);
	}, [fitView]);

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
				<span className="max-md:hidden shrink-0 text-[12px] text-rv-text-tertiary">
					Shared roadmap, read-only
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
				<button
					type="button"
					aria-label="Download roadmap.json"
					onClick={() => download(opened.roadmap)}
					style={{ ...dialogPrimaryButtonStyle, ...small }}
				>
					Download<span className="max-sm:hidden"> roadmap.json</span>
				</button>
			</header>
			<Canvas />
			<SidePanel
				isOpen={selectedNodeId !== null}
				onClose={() => setSelectedNode(null)}
			/>
			{isAboutOpen && (
				<AboutPanel limits={limits} onClose={() => setIsAboutOpen(false)} />
			)}
		</div>
	);
}
