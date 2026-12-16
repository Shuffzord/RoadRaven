import * as Dialog from "@radix-ui/react-dialog";
import { create } from "zustand";
import {
	categoryOf,
	STATUS_CATEGORIES,
	type StatusCategory,
	statusListOf,
} from "../../../../../packages/core/src/statusCategory";
import { revealInFolder } from "../hooks/useFileActions";
import {
	SHOW_FILE_IN_FOLDER_LABEL,
	STATUS_LIST_TITLE,
	statusForHotkey,
} from "../lib/domContract";
import { useRoadmapStore } from "../store/roadmapStore";
import {
	dialogButtonRowStyle,
	dialogDescriptionStyle,
	dialogHelperTextStyle,
	dialogPrimaryButtonStyle,
	dialogScrollContentStyle,
	dialogSecondaryButtonStyle,
	dialogSectionHeadingStyle,
	dialogSectionStyle,
	dialogTitleStyle,
} from "./dialogStyles";
import { statusLabelOf, useStatusColors } from "./RoadmapNode";

/**
 * Read-only window listing the open roadmap's statuses and saying where they
 * live (v0.9.3). Opened from the node menu's Change Status → Edit statuses….
 * Editing statuses in the app is not part of it: the list is the roadmap
 * file's statusConfig.
 */

export const STATUS_LIST_COPY = {
	where:
		"The list is statusConfig in the roadmap's file. To change it, edit that file.",
	own: "This roadmap has its own list: the statuses below, in this order.",
	builtIn:
		"This roadmap has no statusConfig, so it uses the four built-in statuses below. Add a statusConfig list to its file to use your own statuses instead.",
	builtInIds:
		"Every node's status must be in the list or be one of the four built-in ids (not-started, in-progress, completed, blocked); otherwise the file does not load.",
	entryIntro: "One entry looks like this:",
	entryExample: '{ "id": "parked", "label": "Parked", "category": "waiting" }',
	entryFields:
		"id is what a node stores as its status and label is what the card shows. A status other than the four built-in ids may also have a color, written #rrggbb; without one it takes the colour of its category. A status without a category counts as open, except the four built-in ids, which keep their own.",
	numberKeys: "Keys 1 to 9 set the first nine statuses of the list.",
	agents:
		"When an agent or the Event API asks for a category, the app uses the first status of that category in the list.",
	external:
		"When the file changes outside the app and you have no unsaved changes, the app reloads it. If you have unsaved changes, it asks whether to reload the file or keep your changes.",
	unsaved: "This roadmap has no file yet. Save it first.",
} as const;

export const CATEGORY_MEANING: Record<StatusCategory, string> = {
	open: "not started. A new node gets the first open status of the list.",
	active: "being worked on. The card is emphasised.",
	waiting: "held up, as Blocked is. It does not count as done.",
	done: "finished. It counts as done in the parent card's “n / m done” line.",
};

export const useStatusListDialogStore = create<{ open: boolean }>(() => ({
	open: false,
}));

/** Open or close the status list window. */
export function openStatusListDialog(open: boolean): void {
	useStatusListDialogStore.setState({ open });
}

const HOTKEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

const cellStyle = {
	padding: "4px 8px 4px 0",
	fontSize: 12,
	color: "var(--rv-text-primary)",
	textAlign: "left",
} as const;

function StatusRow({ id, hotkey }: { id: string; hotkey?: string }) {
	const schema = useRoadmapStore((s) => s.schema);
	const colors = useStatusColors(id);
	return (
		<tr data-status-row={id}>
			<td style={cellStyle}>
				<span
					aria-hidden="true"
					data-status-swatch=""
					style={{
						display: "inline-block",
						width: 12,
						height: 12,
						borderRadius: 3,
						background: colors.card,
					}}
				/>
			</td>
			<td style={cellStyle}>{statusLabelOf(schema, id)}</td>
			<td style={{ ...cellStyle, fontFamily: "ui-monospace, monospace" }}>
				{id}
			</td>
			<td style={cellStyle}>{categoryOf(schema ?? {}, id)}</td>
			<td style={cellStyle}>{hotkey ?? ""}</td>
		</tr>
	);
}

const codeStyle = {
	display: "block",
	marginTop: 6,
	padding: "6px 8px",
	fontFamily: "ui-monospace, monospace",
	fontSize: 11,
	color: "var(--rv-text-secondary)",
	background: "var(--rv-bg-input)",
	borderRadius: 6,
	userSelect: "all",
	wordBreak: "break-all",
} as const;

export function StatusListDialog() {
	const open = useStatusListDialogStore((s) => s.open);
	const schema = useRoadmapStore((s) => s.schema);
	const saved = useRoadmapStore((s) => Boolean(s.filePath) && !s.isUntitled);
	const source = schema ?? {};
	const statuses = statusListOf(source);
	const hasOwnList = (schema?.statusConfig?.length ?? 0) > 0;
	const hotkeyOf = (id: string) =>
		HOTKEYS.find((k) => statusForHotkey(source, k) === id);

	return (
		<Dialog.Root open={open} onOpenChange={openStatusListDialog}>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[9999] bg-black/60" />
				<Dialog.Content style={{ ...dialogScrollContentStyle, width: 560 }}>
					<Dialog.Title style={dialogTitleStyle}>
						{STATUS_LIST_TITLE}
					</Dialog.Title>
					<Dialog.Description style={dialogDescriptionStyle}>
						{STATUS_LIST_COPY.where}
					</Dialog.Description>
					<p style={dialogDescriptionStyle}>
						{hasOwnList ? STATUS_LIST_COPY.own : STATUS_LIST_COPY.builtIn}
					</p>
					<table style={{ marginTop: 10, borderCollapse: "collapse" }}>
						<thead>
							<tr>
								{["Colour", "Label", "Id", "Category", "Key"].map((h) => (
									<th
										key={h}
										style={{ ...cellStyle, color: "var(--rv-text-tertiary)" }}
									>
										{h}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{statuses.map((s) => (
								<StatusRow key={s.id} id={s.id} hotkey={hotkeyOf(s.id)} />
							))}
						</tbody>
					</table>
					<p style={dialogHelperTextStyle}>{STATUS_LIST_COPY.numberKeys}</p>
					<section style={dialogSectionStyle}>
						<h3 style={dialogSectionHeadingStyle}>One entry</h3>
						<p style={dialogDescriptionStyle}>{STATUS_LIST_COPY.entryIntro}</p>
						<code style={codeStyle}>{STATUS_LIST_COPY.entryExample}</code>
						<p style={dialogDescriptionStyle}>{STATUS_LIST_COPY.entryFields}</p>
						<p style={dialogDescriptionStyle}>{STATUS_LIST_COPY.builtInIds}</p>
					</section>
					<section style={dialogSectionStyle}>
						<h3 style={dialogSectionHeadingStyle}>Categories</h3>
						<ul style={{ ...dialogDescriptionStyle, paddingLeft: 16 }}>
							{STATUS_CATEGORIES.map((c) => (
								<li key={c}>
									<strong>{c}</strong>: {CATEGORY_MEANING[c]}
								</li>
							))}
						</ul>
						<p style={dialogDescriptionStyle}>{STATUS_LIST_COPY.agents}</p>
					</section>
					<section style={dialogSectionStyle}>
						<h3 style={dialogSectionHeadingStyle}>Changing the file</h3>
						<p style={dialogDescriptionStyle}>{STATUS_LIST_COPY.external}</p>
						{!saved && (
							<p style={dialogHelperTextStyle}>{STATUS_LIST_COPY.unsaved}</p>
						)}
					</section>
					<div style={dialogButtonRowStyle}>
						<button
							type="button"
							onClick={() => openStatusListDialog(false)}
							style={dialogSecondaryButtonStyle}
						>
							Close
						</button>
						<button
							type="button"
							disabled={!saved}
							onClick={() => void revealInFolder()}
							style={{
								...dialogPrimaryButtonStyle,
								opacity: saved ? 1 : 0.3,
								cursor: saved ? undefined : "not-allowed",
							}}
						>
							{SHOW_FILE_IN_FOLDER_LABEL}
						</button>
					</div>
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
