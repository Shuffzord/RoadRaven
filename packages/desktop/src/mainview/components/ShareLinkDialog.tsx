import * as Dialog from "@radix-ui/react-dialog";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
	RoadmapNode,
	RoadmapSchema,
} from "../../../../../packages/core/src/schema";
import type { CheckState } from "../../../../../shared/checks";
import { electroview } from "../rpc";
import { packInMain } from "../share/packInMain";
import {
	branchOf,
	CHAT_LINK,
	countCards,
	fileToSend,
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
		hint: "Checks contain the commands, file names, branch names and commits they are about, and the reasons agents gave for changing a test. Their last results go along.",
	},
	{
		key: "links",
		label: "Include branch and pull request links",
		hint: "The repository, branch and pull request of each card.",
	},
	{
		key: "data",
		label: "Include other tool data (metadata)",
		hint: "What agents and tools keep on the cards, and the dates of each card.",
	},
];

const START: ShareChoice = {
	notes: true,
	checks: true,
	links: true,
	data: false,
};
const NOTHING: ShareChoice = {
	notes: false,
	checks: false,
	links: false,
	data: false,
};
const PART_NAMES: Record<keyof ShareChoice, string> = {
	notes: "notes",
	checks: "checks",
	links: "links",
	data: "other tool data",
};

const PARTS = ["notes", "checks", "links", "data"] as const;
/** What a link is to hold: these parts of the roadmap, or of one branch. */
interface Wanted {
	choice: ShareChoice;
	/** The id of the branch's first card; undefined for the whole roadmap. */
	branch?: string;
}
const keyOf = ({ choice, branch = "" }: Wanted) =>
	[branch, ...PARTS.filter((p) => choice[p])].join();
/** The same with one box the other way round. */
const flipped = ({ choice, branch }: Wanted, part: keyof ShareChoice) => ({
	branch,
	choice: { ...choice, [part]: !choice[part] },
});

/** The links made so far for the roadmap as it is, by what they hold. */
type Links = Record<string, MadeLink | undefined>;

/** What the viewer would say about the checks; looking again changes nothing. */
const resultsOf = (states: Record<string, CheckState>) =>
	JSON.stringify(
		Object.values(states).map((s) => [s.nodeId, s.state, s.commit, s.at]),
	);

/** Calls back when an agent or a check changes what a link would hold. */
function onChange(callback: () => void): () => void {
	const stops = [
		// Status and notes change the schema in place.
		useRoadmapStore.subscribe((now, before) => {
			const isSame =
				now.schema === before.schema &&
				now.agentRevision === before.agentRevision &&
				now.statusTick === before.statusTick;
			if (!isSame) callback();
		}),
		useProofStore.subscribe((now, before) => {
			if (resultsOf(now.states) !== resultsOf(before.states)) callback();
		}),
	];
	return () => {
		for (const stop of stops) stop();
	};
}

/**
 * The link that is wanted first, then those that tell what each box adds and
 * what would fit. Each is really packed: how much a part takes depends on what
 * it is packed with.
 */
function useLinks(wanted: Wanted, selected: string | undefined): Links {
	const { choice, branch } = wanted;
	const [links, setLinks] = useState<Links>({});
	const made = useRef<Links>({});
	const [version, setVersion] = useState(0);
	// Ahead of `version`, which a link that is being packed would not see yet.
	const changes = useRef(0);

	useEffect(
		() =>
			onChange(() => {
				changes.current++;
				made.current = {};
				setLinks({});
				setVersion((v) => v + 1);
			}),
		[],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new version starts over.
	useEffect(() => {
		let isCurrent = true;
		const now = { choice, branch };
		const all: Wanted[] = [
			now,
			...PARTS.map((part) => flipped(now, part)),
			{ choice: NOTHING, branch },
			{ choice, branch: selected },
		];
		const make = async () => {
			const { schema } = useRoadmapStore.getState();
			const { states } = useProofStore.getState();
			const before = changes.current;
			if (!schema) return;
			for (const each of all) {
				const key = keyOf(each);
				if (made.current[key]) continue;
				const link = await makeShareLink(
					packInMain,
					schema,
					states,
					each.choice,
					each.branch,
				);
				if (!isCurrent || changes.current !== before) return;
				made.current = { ...made.current, [key]: link };
				setLinks(made.current);
			}
		};
		void make();
		return () => {
			isCurrent = false;
		};
	}, [choice, branch, selected, version]);
	return links;
}

const count = (n: number) => n.toLocaleString("en-US");
const cards = (n: number) => `${count(n)} card${n === 1 ? "" : "s"}`;

/** The open roadmap, or its branch, counted: cards, and those with each part. */
function useCardCounts(
	branch?: string,
): Record<keyof ShareChoice | "all", number> {
	const schema = useRoadmapStore((s) => s.schema);
	const tick = useRoadmapStore((s) => s.statusTick);
	// biome-ignore lint/correctness/useExhaustiveDependencies: notes change the schema in place, and the tick says so.
	return useMemo(
		() => countCards((schema && branchOf(schema, branch)?.nodes) ?? []),
		[schema, branch, tick],
	);
}

/** What a box stands for in this roadmap, in cards and characters. */
function boxNote(
	part: keyof ShareChoice,
	having: number,
	wanted: Wanted,
	links: Links,
): string {
	if (having === 0) return "none in this roadmap";
	const here = links[keyOf(wanted)]?.length ?? Number.NaN;
	const other = links[keyOf(flipped(wanted, part))]?.length ?? Number.NaN;
	const adds = Math.abs(here - other);
	if (!Number.isFinite(adds)) return cards(having);
	const verb = wanted.choice[part] ? "adds" : "would add";
	return `${cards(having)} · ${verb} ${count(adds)}`;
}

interface Fit {
	label: string;
	wanted: Wanted;
	length: number;
}

/** What to leave out for the least loss, if that brings it within `limit`. */
function partsThatFit(
	wanted: Wanted,
	links: Links,
	limit: number,
): Fit | undefined {
	const { choice, branch } = wanted;
	const without = (parts: readonly (keyof ShareChoice)[]): Fit => {
		const less = { ...choice };
		for (const part of parts) less[part] = false;
		const key = keyOf({ choice: less, branch });
		return {
			label: `Leave out ${parts.map((p) => PART_NAMES[p]).join(" and ")}`,
			wanted: { choice: less, branch },
			length: links[key]?.length ?? Number.POSITIVE_INFINITY,
		};
	};
	const ticked = PARTS.filter((part) => choice[part]);
	const one = ticked
		.map((part) => without([part]))
		.sort((a, b) => b.length - a.length);
	return [...one, without(ticked)].find(({ length }) => length <= limit);
}

/** Only the selected card's branch, if that is within `limit`. */
function branchThatFits(
	{ choice, branch }: Wanted,
	links: Links,
	limit: number,
	selected: Branch | undefined,
): Fit | undefined {
	if (!selected || branch !== undefined) return undefined;
	const wanted = { choice, branch: selected.id };
	const length = links[keyOf(wanted)]?.length ?? Number.POSITIVE_INFINITY;
	const label = `Share only “${selected.title}”`;
	return length <= limit ? { label, wanted, length } : undefined;
}

/** One click for each way to make it fit. */
function FitButtons(props: {
	wanted: Wanted;
	links: Links;
	selected: Branch | undefined;
	onChoose(wanted: Wanted): void;
}) {
	const { wanted, links, selected, onChoose } = props;
	const now = links[keyOf(wanted)]?.length ?? 0;
	if (now <= CHAT_LINK) return null;
	const limit = now > MAX_LINK ? MAX_LINK : CHAT_LINK;
	const fits = [
		partsThatFit(wanted, links, limit),
		branchThatFits(wanted, links, limit, selected),
	];
	return fits.map(
		(fit) =>
			fit && (
				<button
					key={fit.label}
					type="button"
					onClick={() => onChoose(fit.wanted)}
					className="flex max-w-full"
					style={{ ...dialogSecondaryButtonStyle, margin: "8px 8px 0 0" }}
				>
					<span className="truncate">{fit.label}</span>
					<span className="shrink-0 whitespace-pre">{`: ${count(fit.length)} characters`}</span>
				</button>
			),
	);
}

function SizeBar({ length }: { length: number }) {
	const isOver = length > MAX_LINK;
	return (
		<div
			aria-hidden="true"
			className="h-[6px] mt-3 rounded-[3px] bg-rv-bg-input overflow-hidden"
		>
			<div
				className="h-full"
				style={{
					width: `${Math.min(100, (length / MAX_LINK) * 100)}%`,
					background: `var(${isOver ? "--rv-status-blocked" : "--rv-accent"})`,
				}}
			/>
		</div>
	);
}

/** A file holds any size. It is sent with the viewer's address, which opens it. */
function SaveFile({ wanted }: { wanted: Wanted }) {
	const [said, setSaid] = useState("");
	const save = async () => {
		const { schema } = useRoadmapStore.getState();
		if (!schema) return;
		const json = fileToSend(schema, wanted.choice, wanted.branch);
		if (!json) return;
		const answer = await electroview?.rpc?.request
			.saveCopy({ json, defaultName: "roadmap.json" })
			.catch(() => undefined);
		if (answer?.path) setSaid("Saved. Send it with the address above.");
		else setSaid(answer ? (answer.problem ?? "") : "It could not be saved.");
	};
	return (
		<>
			<p style={dialogHelperTextStyle}>
				Or send it as a file. Whoever gets it opens this page and drops the file
				on it; nothing is uploaded:
				<br />
				<code className="break-all">{VIEW_URL}</code>
			</p>
			<button
				type="button"
				onClick={() => void save()}
				style={{ ...dialogSecondaryButtonStyle, marginTop: 8 }}
			>
				Save a file to send
			</button>
			<span role="status" className="ml-3 text-[12px] text-rv-text-secondary">
				{said}
			</span>
		</>
	);
}

function OverLimit(props: {
	length: number;
	wanted: Wanted;
	children: ReactNode;
}) {
	const { length } = props;
	const over = Number.isFinite(length)
		? `${count(length - MAX_LINK)} characters`
		: "Far";
	return (
		<>
			<p role="status" style={dialogErrorTextStyle}>
				{over} over the limit of {count(MAX_LINK)}, so there is no link for
				this.
			</p>
			{props.children}
			<SaveFile wanted={props.wanted} />
			<p style={dialogHelperTextStyle}>
				If the file is public on the web, for example in a public GitHub
				repository, this link opens it:
				<br />
				<code className="break-all">{VIEW_URL}?url=https://…</code>
			</p>
		</>
	);
}

function LinkField({ link, total }: { link: string; total: number }) {
	return (
		<>
			<p role="status" style={dialogHelperTextStyle}>
				{cards(total)}. {count(link.length)} of {count(MAX_LINK)} characters.
			</p>
			<input
				type="text"
				readOnly
				aria-label="Share link"
				value={link}
				onFocus={(e) => e.currentTarget.select()}
				style={{ ...dialogInputStyle, width: "100%", marginTop: 8 }}
			/>
			{link.length > CHAT_LINK && (
				<p style={dialogHelperTextStyle}>
					Too long for a message in some chat apps, for example Discord (
					{count(CHAT_LINK)}).
				</p>
			)}
		</>
	);
}

/** The link, or why there is none; nothing while it is made. */
function Outcome(props: {
	made?: MadeLink;
	total: number;
	wanted: Wanted;
	/** What would make it fit. */
	children: ReactNode;
}) {
	const { made, total } = props;
	if (!made) return null;
	// What the viewer refuses, it refuses as a file and by address too.
	if (made.problem)
		return (
			<>
				<p role="status" style={dialogErrorTextStyle}>
					There is no link for this roadmap. {made.problem}
				</p>
				{props.children}
			</>
		);
	return (
		<>
			<SizeBar length={made.length} />
			{made.link ? (
				<>
					<LinkField link={made.link} total={total} />
					{props.children}
				</>
			) : (
				<OverLimit length={made.length} wanted={props.wanted}>
					{props.children}
				</OverLimit>
			)}
		</>
	);
}

function Box(props: {
	label: string;
	hint?: string;
	note: string;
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
				<span className="ml-auto text-[12px] text-rv-text-secondary tabular-nums">
					{props.note}
				</span>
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

function Buttons({ link }: { link: string | null | undefined }) {
	const { copied, isRefused, copy } = useCopy();
	const [hasPreview, setHasPreview] = useState(true);
	const preview = async (url: string) => {
		const answer = await electroview?.rpc?.request
			.openExternal({ url })
			.catch(() => undefined);
		setHasPreview(answer?.ok ?? false);
	};
	return (
		<>
			{isRefused && (
				<p role="alert" style={dialogErrorTextStyle}>
					The clipboard is not available here. Select the link and copy it.
				</p>
			)}
			{!hasPreview && (
				<p role="alert" style={dialogErrorTextStyle}>
					The preview could not be opened. Copy the link and open it in your
					browser.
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
					onClick={() => link && void preview(link)}
					style={{ ...dialogSecondaryButtonStyle, opacity: link ? 1 : 0.5 }}
				>
					Preview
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

/** The whole roadmap, or only the selected card and what is under it. */
function Scope(props: {
	selected: Branch;
	isBranch: boolean;
	onBranch(isBranch: boolean): void;
}) {
	const option = (label: string, isBranch: boolean) => (
		<label className="flex items-center gap-2 mt-[6px] min-w-0">
			<input
				type="radio"
				name="share-scope"
				checked={props.isBranch === isBranch}
				onChange={() => props.onBranch(isBranch)}
			/>
			<span className="truncate" style={dialogFieldLabelStyle}>
				{label}
			</span>
		</label>
	);
	return (
		<fieldset className="mt-3" aria-label="What to share">
			{option("Whole roadmap", false)}
			{option(`Only: ${props.selected.title}`, true)}
		</fieldset>
	);
}

type Branch = Pick<RoadmapNode, "id" | "title">;

const cardOf = (schema: RoadmapSchema | null, id: string | null | undefined) =>
	(schema && id && branchOf(schema, id)?.nodes[0]) || undefined;

/**
 * The card that was selected when the dialog opened, unless it is all there
 * is. It stays the one offered whatever an agent selects or deletes meanwhile:
 * the link must never hold more than the user chose.
 */
function useSelectedBranch(): Branch | undefined {
	const [opened] = useState(() => {
		const { schema, selectedNodeId } = useRoadmapStore.getState();
		const isAll =
			schema?.nodes.length === 1 && schema.nodes[0].id === selectedNodeId;
		return isAll ? undefined : cardOf(schema, selectedNodeId);
	});
	return useRoadmapStore((s) => cardOf(s.schema, opened?.id)) ?? opened;
}

/** What was chosen was chosen for the roadmap that was open then. */
function useCloseOnSwitch(): void {
	useEffect(
		() =>
			useRoadmapStore.subscribe((now, before) => {
				if (now.filePath !== before.filePath)
					useShareStore.setState({ open: false });
			}),
		[],
	);
}

function AlwaysIn({ branch }: { branch?: string }) {
	const trees = useRoadmapStore((s) =>
		branch ? 1 : (s.schema?.nodes.length ?? 0),
	);
	return (
		<p style={dialogHelperTextStyle}>
			Always in the link: the title, the tree, every card's title, id, status
			and type, and the lists of statuses and types.
			{trees > 1 &&
				` This roadmap has ${trees} separate trees. The reader sees only the first.`}
		</p>
	);
}

/** Mounted on each open, so it starts from the usual choice. */
function ShareLink() {
	const selected = useSelectedBranch();
	const [wanted, setWanted] = useState<Wanted>({ choice: START });
	const { choice, branch } = wanted;
	const links = useLinks(wanted, selected?.id);
	const having = useCardCounts(branch);
	const made = links[keyOf(wanted)];
	const link = made?.link;
	const title = useRoadmapStore((s) => s.schema?.title ?? "");
	const held = branch
		? `“${selected?.title}” and everything under it`
		: `the whole roadmap “${title}”`;
	useCloseOnSwitch();

	return (
		<>
			<Dialog.Description style={dialogDescriptionStyle}>
				This link contains {held}. Anyone who has the link can read it, and you
				cannot take it back. Nothing is uploaded: the roadmap is inside the link
				itself.
			</Dialog.Description>
			{selected && (
				<Scope
					selected={selected}
					isBranch={branch !== undefined}
					onBranch={(is) =>
						setWanted({ choice, branch: is ? selected.id : undefined })
					}
				/>
			)}
			<AlwaysIn branch={branch} />
			{BOXES.map(({ key, label, hint }) => (
				<Box
					key={key}
					label={label}
					hint={hint}
					note={boxNote(key, having[key], wanted, links)}
					checked={choice[key]}
					onToggle={() => setWanted(flipped(wanted, key))}
				/>
			))}
			<Outcome made={made} total={having.all} wanted={wanted}>
				<FitButtons
					wanted={wanted}
					links={links}
					selected={selected}
					onChoose={setWanted}
				/>
			</Outcome>
			<Buttons link={link} />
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
					<ShareLink />
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
