import { useEffect, useRef } from "react";

const INSTALL = "https://github.com/Shuffzord/RoadRaven#install";

const WITH_ROADRAVEN = [
	"Change the roadmap, and keep it as a plain file in your project.",
	"See agents update it live as they work: Claude Code or any other MCP host.",
	"Run the checks. An agent's task whose check fails is not accepted as done.",
	"Follow the plan files of spec-kit, GSD, BMAD, Task Master, Backlog.md and markdown checklists.",
];

const HEADING = "text-[13px] font-semibold text-rv-text-primary mb-1";
const LIST = "list-disc ml-4 text-[12px] leading-[1.5] text-rv-text-secondary";

/** What this page cannot do, and what RoadRaven itself adds. */
export function AboutPanel({
	limits,
	onClose,
}: {
	limits: string[];
	onClose(): void;
}) {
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
			<div className="grid gap-x-8 gap-y-3 md:grid-cols-2 max-w-[1100px]">
				<div>
					<h2 className={HEADING}>In this view</h2>
					<ul className={LIST}>
						{limits.map((limit) => (
							<li key={limit}>{limit}</li>
						))}
					</ul>
				</div>
				<div>
					<h2 className={HEADING}>With RoadRaven itself you can</h2>
					<ul className={LIST}>
						{WITH_ROADRAVEN.map((line) => (
							<li key={line}>{line}</li>
						))}
					</ul>
				</div>
				<p className="md:col-span-2 text-[12px] leading-[1.7] text-rv-text-secondary">
					To start it in your browser, run{" "}
					<code className="px-1 py-0.5 rounded-[3px] bg-rv-bg-elevated text-rv-text-primary">
						npx @roadraven/mcp
					</code>{" "}
					in a terminal (needs Node.js 24 or newer). Or{" "}
					<a
						href={INSTALL}
						target="_blank"
						rel="noopener noreferrer"
						className="text-rv-accent underline"
					>
						install the desktop app
					</a>
					. To take this roadmap along, download roadmap.json above and open it
					there with File, Open.
				</p>
			</div>
		</section>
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
