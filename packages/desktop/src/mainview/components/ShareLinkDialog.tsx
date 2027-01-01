import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import {
	CHAT_LINK,
	MAX_LINK,
	type MadeLink,
	makeShareLink,
	type ShareChoice,
	VIEW_URL,
} from "../share/shareLink";
import { useProofStore } from "../store/proofStore";
import { useRoadmapStore } from "../store/roadmapStore";
import { useShareStore } from "../store/shareStore";
import {
	dialogButtonRowStyle,
	dialogDescriptionStyle,
	dialogErrorTextStyle,
	dialogFieldLabelStyle,
	dialogHelperTextStyle,
	dialogInputStyle,
	dialogPrimaryButtonStyle,
	dialogScrollContentStyle,
	dialogSecondaryButtonStyle,
	dialogTitleStyle,
} from "./dialogStyles";

const BOXES: { key: keyof ShareChoice; label: string; hint?: string }[] = [
	{ key: "notes", label: "Include notes" },
	{
		key: "checks",
		label: "Include checks",
		hint: "Checks contain the commands and file names they run, and the reasons agents gave for changing a test. Their last results go along.",
	},
	{
		key: "data",
		label: "Include other tool data (metadata)",
		hint: "What agents and tools keep on the cards, and the dates of each card.",
	},
];

const START: ShareChoice = { notes: true, checks: true, data: false };

interface Made extends MadeLink {
	/** The same link with the notes left out. */
	withoutNotes: MadeLink;
}

async function makeLink(choice: ShareChoice): Promise<Made | null> {
	const { schema } = useRoadmapStore.getState();
	const { states } = useProofStore.getState();
	if (!schema) return null;
	const make = (c: ShareChoice) => makeShareLink(schema, states, c);
	return {
		...(await make(choice)),
		withoutNotes: await make({ ...choice, notes: false }),
	};
}

/**
 * The link of the open roadmap for this choice, made anew when an agent
 * changes the roadmap meanwhile; null while it is made.
 */
function useShareLink(choice: ShareChoice): Made | "failed" | null {
	const [made, setMade] = useState<Made | "failed" | null>(null);
	useEffect(() => {
		let turn = 0;
		const update = () => {
			const mine = ++turn;
			const show = (result: Made | "failed" | null) => {
				if (mine === turn) setMade(result);
			};
			setMade(null);
			makeLink(choice).then(show, () => show("failed"));
		};
		update();
		const unsubscribe = useRoadmapStore.subscribe((now, before) => {
			// Status and notes change the schema in place.
			const isSame =
				now.schema === before.schema &&
				now.agentRevision === before.agentRevision &&
				now.statusTick === before.statusTick;
			if (!isSame) update();
		});
		return () => {
			turn = Number.NaN;
			unsubscribe();
		};
	}, [choice]);
	return made;
}

const count = (n: number) => n.toLocaleString("en-US");

function WithoutNotes({ made, limit }: { made: Made; limit: number }) {
	const { link, length } = made.withoutNotes;
	if (!link || length > limit || length === made.length) return null;
	return <> Without notes it would be {count(length)} characters.</>;
}

function NoLink({ made }: { made: Made }) {
	// What the viewer refuses, it refuses by address too.
	if (made.problem)
		return (
			<p role="status" style={dialogErrorTextStyle}>
				There is no link for this roadmap. {made.problem}
			</p>
		);
	return (
		<div role="status">
			<p style={dialogErrorTextStyle}>
				This roadmap is too big for a link: it would take {count(made.length)}{" "}
				characters, and the most is {count(MAX_LINK)}.
				<WithoutNotes made={made} limit={MAX_LINK} />
			</p>
			<p style={dialogHelperTextStyle}>
				You can share its address instead. Put the roadmap file somewhere
				public, for example in a public GitHub repository, and send this link
				with the address of the file at the end:
				<br />
				<code className="break-all">{VIEW_URL}?url=https://…</code>
			</p>
		</div>
	);
}

function LinkField({ made, link }: { made: Made; link: string }) {
	return (
		<>
			<input
				type="text"
				readOnly
				aria-label="Share link"
				value={link}
				onFocus={(e) => e.currentTarget.select()}
				style={{ ...dialogInputStyle, width: "100%", marginTop: 14 }}
			/>
			<p role="status" style={dialogHelperTextStyle}>
				{count(made.length)} characters.
				{made.length > CHAT_LINK && (
					<>
						{" "}
						That is too long for a message in some chat apps, for example
						Discord.
						<WithoutNotes made={made} limit={CHAT_LINK} />
					</>
				)}
			</p>
		</>
	);
}

function Box(props: {
	label: string;
	hint?: string;
	checked: boolean;
	onToggle(): void;
}) {
	return (
		<div style={{ marginTop: 10 }}>
			<label className="flex items-center gap-2">
				<input
					type="checkbox"
					checked={props.checked}
					onChange={props.onToggle}
				/>
				<span style={dialogFieldLabelStyle}>{props.label}</span>
			</label>
			{props.hint && (
				<p style={{ ...dialogHelperTextStyle, margin: "2px 0 0 22px" }}>
					{props.hint}
				</p>
			)}
		</div>
	);
}

/** `copied` is the link on the clipboard, which the boxes may leave behind. */
function useCopy() {
	const [copied, setCopied] = useState<string | null>(null);
	const [isRefused, setIsRefused] = useState(false);
	const copy = async (link: string) => {
		try {
			await navigator.clipboard.writeText(link);
			setCopied(link);
			setIsRefused(false);
		} catch {
			setIsRefused(true);
		}
	};
	return { copied, isRefused, copy };
}

/** The link, or why there is none; nothing while it is made. */
function Outcome({ result }: { result: Made | "failed" | null }) {
	if (result === "failed")
		return (
			<p role="alert" style={dialogErrorTextStyle}>
				The link could not be made here.
			</p>
		);
	if (!result) return null;
	if (!result.link) return <NoLink made={result} />;
	return <LinkField made={result} link={result.link} />;
}

/** Mounted on each open, so the link is of the roadmap as it is now. */
function ShareLink() {
	const [choice, setChoice] = useState(START);
	const result = useShareLink(choice);
	const link = result === "failed" ? null : result?.link;
	const { copied, isRefused, copy } = useCopy();

	const toggle = (key: keyof ShareChoice) => {
		setChoice((c) => ({ ...c, [key]: !c[key] }));
	};

	return (
		<>
			{BOXES.map((box) => (
				<Box
					key={box.key}
					label={box.label}
					hint={box.hint}
					checked={choice[box.key]}
					onToggle={() => toggle(box.key)}
				/>
			))}
			<Outcome result={result} />
			{isRefused && (
				<p role="alert" style={dialogErrorTextStyle}>
					The clipboard is not available here. Select the link and copy it.
				</p>
			)}
			<div style={dialogButtonRowStyle}>
				<button
					type="button"
					onClick={() => useShareStore.setState({ open: false })}
					style={dialogSecondaryButtonStyle}
				>
					Close
				</button>
				<button
					type="button"
					disabled={!link}
					onClick={() => link && void copy(link)}
					style={{ ...dialogPrimaryButtonStyle, opacity: link ? 1 : 0.5 }}
				>
					{link && copied === link ? "Copied" : "Copy link"}
				</button>
			</div>
		</>
	);
}

/** File > Copy Share Link…: a link that holds the open roadmap. */
export function ShareLinkDialog() {
	const open = useShareStore((s) => s.open);
	return (
		<Dialog.Root
			open={open}
			onOpenChange={(next) => useShareStore.setState({ open: next })}
		>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[9999] bg-black/60" />
				<Dialog.Content style={dialogScrollContentStyle}>
					<Dialog.Title style={dialogTitleStyle}>Copy share link</Dialog.Title>
					<Dialog.Description style={dialogDescriptionStyle}>
						This link contains the whole roadmap. Anyone who has the link can
						read it, and you cannot take it back. Nothing is uploaded: the
						roadmap is inside the link itself.
					</Dialog.Description>
					<ShareLink />
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
