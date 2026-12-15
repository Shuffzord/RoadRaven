import { useState } from "react";
import {
	METADATA_ADD_ROW_LABEL,
	METADATA_KEY_PLACEHOLDER,
	METADATA_VALUE_PLACEHOLDER,
} from "../lib/domContract";

interface MetadataEditorProps {
	metadata: Record<string, unknown>;
	onChange: (metadata: Record<string, unknown>) => void;
}

interface Row {
	id: string;
	key: string;
	value: string;
}

function newRowId(): string {
	return crypto.randomUUID();
}

function toRows(m: Record<string, unknown>): Row[] {
	return Object.entries(m).map(([key, value]) => ({
		id: newRowId(),
		key,
		value: typeof value === "string" ? value : JSON.stringify(value),
	}));
}

function toRecord(rows: Row[]): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const { key, value } of rows) {
		if (!key.trim()) continue;
		out[key] = value;
	}
	return out;
}

/** The same keys with the same values, in any order. */
function sameRecord(
	a: Record<string, unknown>,
	b: Record<string, unknown>,
): boolean {
	const keys = Object.keys(a);
	return (
		keys.length === Object.keys(b).length &&
		keys.every((k) => Object.hasOwn(b, k) && a[k] === b[k])
	);
}

// Component owns rows state for the lifetime of its mount. Parent (SidePanel)
// uses key={selectedNode.id} to remount when the selected node changes. A
// metadata change made elsewhere (a link edit, Unlink, undo, an agent's write)
// re-seeds the rows; the editor's own writes come back equal to its rows and
// leave them alone, so an empty row and the focused input survive a keystroke.
export function MetadataEditor({ metadata, onChange }: MetadataEditorProps) {
	const [rows, setRows] = useState<Row[]>(() => toRows(metadata));
	const [seenMetadata, setSeenMetadata] = useState(metadata);
	if (metadata !== seenMetadata) {
		setSeenMetadata(metadata);
		if (!sameRecord(toRecord(toRows(metadata)), toRecord(rows))) {
			setRows(toRows(metadata));
		}
	}

	const persist = (next: Row[]) => {
		setRows(next);
		onChange(toRecord(next));
	};

	if (rows.length === 0) {
		return (
			<div className="flex flex-col gap-2">
				<div className="text-[13px] text-rv-text-tertiary">
					No metadata. Click + to add a key-value pair.
				</div>
				<AddButton
					onClick={() => persist([{ id: newRowId(), key: "", value: "" }])}
				/>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-2">
			<div className="grid grid-cols-[1fr_1fr_auto] gap-x-2 gap-y-1 items-center">
				{rows.map((row) => (
					<RowControls
						key={row.id}
						row={row}
						onKeyChange={(k) =>
							persist(rows.map((r) => (r.id === row.id ? { ...r, key: k } : r)))
						}
						onValueChange={(v) =>
							persist(
								rows.map((r) => (r.id === row.id ? { ...r, value: v } : r)),
							)
						}
						onRemove={() => persist(rows.filter((r) => r.id !== row.id))}
					/>
				))}
			</div>
			<AddButton
				onClick={() =>
					persist([...rows, { id: newRowId(), key: "", value: "" }])
				}
			/>
		</div>
	);
}

function RowControls({
	row,
	onKeyChange,
	onValueChange,
	onRemove,
}: {
	row: Row;
	onKeyChange: (k: string) => void;
	onValueChange: (v: string) => void;
	onRemove: () => void;
}) {
	return (
		<>
			<input
				type="text"
				value={row.key}
				onChange={(e) => onKeyChange(e.target.value)}
				placeholder={METADATA_KEY_PLACEHOLDER}
				className="text-[13px] bg-rv-bg-input border border-rv-border rounded px-2 py-1 text-rv-text-primary focus:border-rv-border-focus outline-none"
			/>
			<input
				type="text"
				value={row.value}
				onChange={(e) => onValueChange(e.target.value)}
				placeholder={METADATA_VALUE_PLACEHOLDER}
				className="text-[13px] bg-rv-bg-input border border-rv-border rounded px-2 py-1 text-rv-text-primary focus:border-rv-border-focus outline-none"
			/>
			<button
				type="button"
				onClick={onRemove}
				aria-label={`Delete metadata row "${row.key}"`}
				className="w-5 h-5 flex items-center justify-center rounded text-rv-text-tertiary hover:text-rv-status-blocked hover:bg-rv-bg-hover"
			>
				<svg
					aria-hidden="true"
					width={10}
					height={10}
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth={2}
				>
					<line x1="18" y1="6" x2="6" y2="18" />
					<line x1="6" y1="6" x2="18" y2="18" />
				</svg>
			</button>
		</>
	);
}

function AddButton({ onClick }: { onClick: () => void }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="inline-flex items-center gap-1 text-[11px] font-normal text-rv-text-secondary hover:text-rv-text-primary self-start"
		>
			{METADATA_ADD_ROW_LABEL}
		</button>
	);
}
