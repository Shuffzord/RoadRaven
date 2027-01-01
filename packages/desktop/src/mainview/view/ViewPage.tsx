import { useCallback, useEffect, useRef, useState } from "react";
import { dialogPrimaryButtonStyle } from "../components/dialogStyles";
import { ShareProblem } from "../share/sharedRoadmap";
import { type Opened, openFile, openShared, showShared } from "./openShared";
import { MessagePage, ViewApp } from "./ViewApp";

/** This repository's own samples, by their public addresses. */
const SAMPLES = [
	["A project, 152 cards", "gsd-roadmap.json"],
	["A reading plan", "parenting-roadmap.json"],
	["Tasks with checks", "node-checks.json"],
] as const;
const sampleLink = (file: string) =>
	`?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/${file}`;

type Shown =
	| { page: "opening" }
	| { page: "door" }
	| { page: "problem"; text: string }
	| { page: "roadmap"; opened: Opened; turn: number };

const problemOf = (error: unknown) =>
	error instanceof ShareProblem
		? error.message
		: "This browser could not read it. A current version of Chrome, Edge, Firefox or Safari can.";

function OpenFile({ onFile }: { onFile(file: File): void }) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<div className="flex flex-col items-center gap-2">
			<button
				type="button"
				onClick={() => input.current?.click()}
				style={dialogPrimaryButtonStyle}
			>
				Open a file
			</button>
			<input
				ref={input}
				type="file"
				accept=".json,application/json"
				aria-label="Roadmap file"
				className="hidden"
				onChange={(e) => {
					const file = e.target.files?.[0];
					// The same file can be picked again after a change.
					e.target.value = "";
					if (file) onFile(file);
				}}
			/>
			<p className="text-[13px] text-rv-text-secondary">
				Or drop a roadmap.json anywhere on this page. It stays in this tab;
				nothing is uploaded.
			</p>
		</div>
	);
}

/** The page without a link: what it is for, and ways to see a roadmap. */
function FrontDoor({ onFile }: { onFile(file: File): void }) {
	return (
		<MessagePage title="Open a roadmap">
			<p className="max-w-[520px] text-[14px] leading-[1.6] text-rv-text-secondary">
				This page shows RoadRaven roadmaps, with nothing to install. Somebody
				sent you a link? Open all of it: the roadmap is inside the link.
			</p>
			<OpenFile onFile={onFile} />
			<p className="text-[13px] text-rv-text-secondary">
				Or look at a sample:{" "}
				{SAMPLES.map(([name, file], i) => (
					<span key={file}>
						{i > 0 && " · "}
						<a className="text-rv-accent underline" href={sampleLink(file)}>
							{name}
						</a>
					</span>
				))}
			</p>
		</MessagePage>
	);
}

/** Calls back with a file dropped anywhere on the page. */
function useDroppedFile(onFile: (file: File) => void): void {
	useEffect(() => {
		const over = (e: DragEvent) => e.preventDefault();
		const drop = (e: DragEvent) => {
			// Without this the browser leaves the page for the file.
			e.preventDefault();
			const file = e.dataTransfer?.files[0];
			if (file) onFile(file);
		};
		window.addEventListener("dragover", over);
		window.addEventListener("drop", drop);
		return () => {
			window.removeEventListener("dragover", over);
			window.removeEventListener("drop", drop);
		};
	}, [onFile]);
}

/** What the address names, or a file the visitor opens. */
export function ViewPage() {
	const [shown, setShown] = useState<Shown>({ page: "opening" });
	const turn = useRef(0);

	const show = useCallback(async (opening: Promise<Opened | null>) => {
		const mine = ++turn.current;
		const next = await opening.then(
			(opened): Shown =>
				opened ? { page: "roadmap", opened, turn: mine } : { page: "door" },
			(error): Shown => ({ page: "problem", text: problemOf(error) }),
		);
		if (mine !== turn.current) return;
		if (next.page === "roadmap") {
			showShared(next.opened);
			document.title = `${next.opened.roadmap.title} · RoadRaven`;
		}
		setShown(next);
	}, []);
	const onFile = useCallback((file: File) => void show(openFile(file)), [show]);
	useDroppedFile(onFile);
	useEffect(() => void show(openShared(window.location)), [show]);

	if (shown.page === "roadmap")
		return <ViewApp key={shown.turn} opened={shown.opened} />;
	if (shown.page === "door") return <FrontDoor onFile={onFile} />;
	if (shown.page === "opening")
		return <MessagePage title="Opening the roadmap…" />;
	return (
		<MessagePage title="This roadmap cannot be opened" text={shown.text}>
			<OpenFile onFile={onFile} />
		</MessagePage>
	);
}
