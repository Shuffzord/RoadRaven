import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	dialogPrimaryButtonStyle,
	dialogSecondaryButtonStyle,
} from "../components/dialogStyles";

export const DEMO = "https://shuffzord.github.io/RoadRaven/demo/";
export const PROJECT = "https://github.com/Shuffzord/RoadRaven";
const COMMAND = "npx @roadraven/mcp";

/** What RoadRaven is, in one line. */
export const WHAT_IT_IS = "a live task tree for AI coding agents";

const WITH_ROADRAVEN = [
	"Change the roadmap, and keep it as a plain file in your project.",
	"See agents update it live as they work: Claude Code or any other MCP host.",
	"Run the checks. An agent's task whose check fails is not accepted as done.",
	"Follow the plan files of spec-kit, GSD, BMAD, Task Master, Backlog.md and markdown checklists.",
];

const HEADING = "text-[13px] font-semibold text-rv-text-primary mb-1";
const LIST = "list-disc ml-4 text-[12px] leading-[1.5] text-rv-text-secondary";
const TEXT = "text-[12px] leading-[1.6] text-rv-text-secondary";
const small = { padding: "6px 12px", fontSize: 12 } as const;

export function OutLink({ to, children }: { to: string; children: string }) {
	return (
		<a
			href={to}
			target="_blank"
			rel="noopener noreferrer"
			className="text-rv-accent underline"
		>
			{children}
		</a>
	);
}

export function DemoButton() {
	return (
		<a
			href={DEMO}
			target="_blank"
			rel="noopener noreferrer"
			className="shrink-0 whitespace-nowrap"
			style={{ ...dialogPrimaryButtonStyle, ...small }}
		>
			See a live demo
		</a>
	);
}

function Command() {
	const [said, setSaid] = useState("Copy");
	const copy = () =>
		navigator.clipboard
			.writeText(COMMAND)
			.then(() => setSaid("Copied"))
			.catch(() => setSaid("Select and copy it"));
	return (
		<span className="inline-flex items-center gap-2">
			<code className="px-2 py-1 rounded-[4px] bg-rv-bg-elevated text-rv-text-primary">
				{COMMAND}
			</code>
			<button
				type="button"
				aria-label={`${said} the command`}
				onClick={() => void copy()}
				style={{ ...dialogSecondaryButtonStyle, ...small }}
			>
				{said}
			</button>
		</span>
	);
}

function Everything(props: { limits: string[]; download: ReactNode }) {
	const { limits, download } = props;
	return (
		<div className="grid gap-x-8 gap-y-3 md:grid-cols-2 max-w-[1100px]">
			<div>
				<h2 className={HEADING}>With RoadRaven itself you can</h2>
				<ul className={LIST}>
					{WITH_ROADRAVEN.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</div>
			<div>
				<h2 className={HEADING}>In this view</h2>
				<ul className={LIST}>
					{limits.map((limit) => (
						<li key={limit}>{limit}</li>
					))}
				</ul>
			</div>
			<div
				className={`md:col-span-2 flex flex-wrap items-center gap-3 ${TEXT}`}
			>
				<span>Start it in your browser (needs Node.js 24 or newer):</span>
				<Command />
				<OutLink to={`${PROJECT}#install`}>Install the desktop app</OutLink>
				<OutLink to={PROJECT}>Project page</OutLink>
			</div>
			<div
				className={`md:col-span-2 flex flex-wrap items-center gap-3 ${TEXT}`}
			>
				{/* A phone has no room for it in the bar. */}
				<span className="sm:hidden">{download}</span>
				<span>
					To take this roadmap along, download it and open the file in RoadRaven
					with File, Open.
				</span>
			</div>
		</div>
	);
}

/** What this page cannot do, and what RoadRaven itself adds. */
export function AboutPanel({
	limits,
	download,
	onClose,
}: {
	limits: string[];
	download: ReactNode;
	onClose(): void;
}) {
	// On a small screen the panel starts with what matters, and leaves the
	// screen to the roadmap.
	const [isShort, setIsShort] = useState(() => window.innerWidth < 768);
	return (
		<section
			id="about-view"
			aria-label="About this view"
			className="[grid-area:status] relative max-h-[42vh] overflow-y-auto bg-rv-bg-panel border-t border-rv-border px-4 py-3 pr-12"
		>
			<button
				type="button"
				aria-label="Close this panel"
				onClick={onClose}
				className="absolute top-2 right-2 w-8 h-8 rounded-[6px] text-[18px] leading-none text-rv-text-secondary hover:bg-rv-bg-hover"
			>
				×
			</button>
			{isShort ? (
				<>
					<p className={TEXT}>
						You see a copy, which does not update. It was made with RoadRaven,{" "}
						{WHAT_IT_IS}.
					</p>
					<div className="mt-2 flex gap-2">
						<DemoButton />
						<button
							type="button"
							onClick={() => setIsShort(false)}
							style={{ ...dialogSecondaryButtonStyle, ...small }}
						>
							More about this view
						</button>
					</div>
				</>
			) : (
				<Everything limits={limits} download={download} />
			)}
		</section>
	);
}

/** What stays when the panel is closed. */
export function MadeWith() {
	return (
		<footer className="[grid-area:status] px-4 py-1 text-right text-[11px] text-rv-text-secondary bg-rv-bg-toolbar border-t border-rv-border">
			<OutLink to={PROJECT}>Made with RoadRaven</OutLink>
		</footer>
	);
}

/** Gives focus back to the button that opens the panel, once it is closed. */
export function useFocusAfterClose(isOpen: boolean) {
	const button = useRef<HTMLButtonElement>(null);
	const wasOpen = useRef(isOpen);
	useEffect(() => {
		if (wasOpen.current && !isOpen) button.current?.focus();
		wasOpen.current = isOpen;
	}, [isOpen]);
	return button;
}
