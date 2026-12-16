import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { create } from "zustand";
import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { statusListOf } from "../../../../../packages/core/src/statusCategory";
import {
	STATUS_LIST_SAVE_LABEL,
	STATUS_LIST_TEXT_LABEL,
	STATUS_LIST_TITLE,
} from "../lib/domContract";
import { parseStatusListText } from "../lib/statusListEdit";
import { useRoadmapStore } from "../store/roadmapStore";
import {
	dialogButtonRowStyle,
	dialogErrorTextStyle,
	dialogHelperTextStyle,
	dialogInputStyle,
	dialogPrimaryButtonStyle,
	dialogScrollContentStyle,
	dialogSecondaryButtonStyle,
	dialogTitleStyle,
} from "./dialogStyles";

/**
 * The open roadmap's status list as JSON in a text area (st-editor). Opened
 * from the node menu's Change Status → Edit statuses…. Save checks the text
 * (parseStatusListText) and writes it as the roadmap's statusConfig.
 */

export const useStatusListDialogStore = create<{ open: boolean }>(() => ({
	open: false,
}));

/** Open or close the status list window. */
export function openStatusListDialog(open: boolean): void {
	useStatusListDialogStore.setState({ open });
}

const HINT =
	'Each entry has an "id", a "label", a "category" (open, active, waiting or done) and may have a "color". The order sets keys 1 to 9.';

const textAreaStyle = {
	...dialogInputStyle,
	width: "100%",
	height: "auto",
	marginTop: 10,
	padding: 8,
	fontFamily: "ui-monospace, monospace",
	fontSize: 12,
	resize: "vertical",
	boxSizing: "border-box",
} as const;

/** Mounted on each open, so it starts from the roadmap's current list. */
function StatusListEditor({ schema }: { schema: RoadmapSchema | null }) {
	const [initial] = useState(() =>
		JSON.stringify(statusListOf(schema ?? {}), null, 2),
	);
	const [text, setText] = useState(initial);
	const [error, setError] = useState<string | null>(null);

	const save = () => {
		if (text !== initial) {
			const result = parseStatusListText(text, schema ?? { nodes: [] });
			if (!result.ok) {
				setError(result.message);
				return;
			}
			useRoadmapStore.getState().setStatusConfig(result.list);
		}
		openStatusListDialog(false);
	};

	return (
		<>
			<Dialog.Description style={dialogHelperTextStyle}>
				{HINT}
			</Dialog.Description>
			<textarea
				aria-label={STATUS_LIST_TEXT_LABEL}
				value={text}
				onChange={(e) => setText(e.target.value)}
				rows={16}
				spellCheck={false}
				style={textAreaStyle}
			/>
			{error && (
				<p role="alert" style={dialogErrorTextStyle}>
					{error}
				</p>
			)}
			<div style={dialogButtonRowStyle}>
				<button
					type="button"
					onClick={() => openStatusListDialog(false)}
					style={dialogSecondaryButtonStyle}
				>
					Cancel
				</button>
				<button type="button" onClick={save} style={dialogPrimaryButtonStyle}>
					{STATUS_LIST_SAVE_LABEL}
				</button>
			</div>
		</>
	);
}

export function StatusListDialog() {
	const open = useStatusListDialogStore((s) => s.open);
	const schema = useRoadmapStore((s) => s.schema);

	return (
		<Dialog.Root open={open} onOpenChange={openStatusListDialog}>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[9999] bg-black/60" />
				<Dialog.Content style={{ ...dialogScrollContentStyle, width: 560 }}>
					<Dialog.Title style={dialogTitleStyle}>
						{STATUS_LIST_TITLE}
					</Dialog.Title>
					<StatusListEditor schema={schema} />
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
