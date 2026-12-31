import * as Dialog from "@radix-ui/react-dialog";
import {
	type CSSProperties,
	forwardRef,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type {
	BrowserHostRequests,
	DirEntry,
} from "../../../../../shared/browserProtocol";
import {
	dialogButtonRowStyle,
	dialogContentStyle,
	dialogDescriptionStyle,
	dialogErrorTextStyle,
	dialogHelperTextStyle,
	dialogInputStyle,
	dialogPrimaryButtonStyle,
	dialogSecondaryButtonStyle,
	dialogTitleStyle,
} from "../components/dialogStyles";
import {
	type PendingPick,
	settlePick,
	usePathDialogStore,
} from "./pathDialogStore";

type Listing = BrowserHostRequests["browser.listDir"]["response"];
export type ListDir = (path: string | null) => Promise<Listing>;

// Above the app's own dialogs (overlay 9999, content 10000): Save As can be
// asked for from one of them (SaveFailureModal).
const contentStyle: CSSProperties = {
	...dialogContentStyle,
	width: 680,
	zIndex: 10002,
	display: "flex",
	flexDirection: "column",
	maxHeight: "calc(100vh - 48px)",
};

const fieldStyle: CSSProperties = {
	...dialogInputStyle,
	width: "auto",
	flex: 1,
	minWidth: 0,
};

const smallButtonStyle: CSSProperties = {
	...dialogSecondaryButtonStyle,
	padding: "0 10px",
	height: 28,
	fontSize: 12,
};

const listStyle: CSSProperties = {
	marginTop: 10,
	height: 280,
	overflowY: "auto",
	background: "var(--rv-bg-input)",
	border: "1px solid var(--rv-border)",
	borderRadius: 6,
	padding: 4,
};

const labelStyle: CSSProperties = {
	fontSize: 12,
	color: "var(--rv-text-secondary)",
	width: 64,
	flexShrink: 0,
};

function EntryIcon({ kind }: { kind: DirEntry["kind"] }) {
	return (
		<svg
			aria-hidden="true"
			width="14"
			height="14"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			className="shrink-0 text-rv-text-tertiary"
		>
			{kind === "dir" ? (
				<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
			) : (
				<>
					<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
					<path d="M14 3v5h5" />
				</>
			)}
		</svg>
	);
}

function hasExtension(name: string, extensions: string[]): boolean {
	const lower = name.toLowerCase();
	return extensions.some((ext) => lower.endsWith(`.${ext.toLowerCase()}`));
}

/** Folders first, then the files of the asked-for kind, each by name. */
function visibleEntries(listing: Listing | null, extensions: string[]) {
	return (listing?.entries ?? [])
		.filter((e) => e.kind === "dir" || hasExtension(e.name, extensions))
		.sort(
			(a, b) =>
				Number(b.kind === "dir") - Number(a.kind === "dir") ||
				a.name.localeCompare(b.name),
		);
}

/** The row a list key moves the focus to, from row `index` of `last + 1`;
 *  null for a key the list does not move on. */
function rowForKey(key: string, index: number, last: number): number | null {
	const wanted: Record<string, number> = {
		ArrowDown: index + 1,
		ArrowUp: index - 1,
		Home: 0,
		End: last,
	};
	return key in wanted ? Math.min(Math.max(wanted[key], 0), last) : null;
}

const extensionList = (extensions: string[]): string =>
	extensions.map((ext) => `.${ext}`).join(", ");

/** The folder on show: its listing, the text of the path field, an error. */
function useFolderListing(listDir: ListDir, initial: string | undefined) {
	const [listing, setListing] = useState<Listing | null>(null);
	const [folder, setFolder] = useState(initial ?? "");
	const [error, setError] = useState<string | null>(null);
	// The newest listing asked for; an older answer must not overwrite it.
	const asked = useRef(0);

	const go = useCallback(
		(path: string | null) => {
			const turn = ++asked.current;
			listDir(path)
				.then((next) => {
					if (turn !== asked.current) return;
					setListing(next);
					setFolder(next.path);
					setError(next.error ?? null);
				})
				.catch((e: unknown) => {
					if (turn === asked.current) {
						setError(e instanceof Error ? e.message : String(e));
					}
				});
		},
		[listDir],
	);

	useEffect(() => {
		go(initial ?? null);
	}, [go, initial]);

	return { listing, folder, setFolder, error, go };
}

interface FolderBarProps {
	folder: string;
	parent: string | null;
	onType: (text: string) => void;
	/** Enter in the field: the typed path is the answer or the next folder. */
	onSubmit: (typed: string) => void;
	onGo: (path: string) => void;
}

/** The path field and the shortcuts beside it. */
const FolderBar = forwardRef<HTMLInputElement, FolderBarProps>(
	function FolderBar({ folder, parent, onType, onSubmit, onGo }, ref) {
		const places = usePathDialogStore((s) => s.places);
		const shortcuts = [
			{ label: "Up", path: parent },
			{ label: "Workspace", path: places.workspaceDir },
			{ label: "Home", path: places.homeDir || null },
		];
		return (
			<div className="flex items-center gap-2" style={{ marginTop: 14 }}>
				<label htmlFor="rv-path-folder" style={labelStyle}>
					Folder
				</label>
				<input
					id="rv-path-folder"
					ref={ref}
					value={folder}
					spellCheck={false}
					autoComplete="off"
					onChange={(e) => onType(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== "Enter") return;
						e.preventDefault();
						onSubmit(folder.trim());
					}}
					style={fieldStyle}
				/>
				{shortcuts.map(({ label, path }) =>
					// "Up" stays in place at the top of a drive, greyed out; a
					// place the host does not have is left out.
					path || label === "Up" ? (
						<button
							key={label}
							type="button"
							disabled={!path}
							onClick={() => path && onGo(path)}
							style={{ ...smallButtonStyle, opacity: path ? 1 : 0.5 }}
						>
							{label}
						</button>
					) : null,
				)}
			</div>
		);
	},
);

interface EntryListProps {
	entries: DirEntry[];
	chosen: string | null;
	/** Rows the arrow keys land on become the choice (Open, not Save: it
	 *  would overwrite a typed name). */
	chooseOnFocus: boolean;
	emptyText: string | null;
	onChoose: (entry: DirEntry) => void;
	/** Enter or a double click on a file. */
	onOpenFile: (entry: DirEntry) => void;
	onUp: () => void;
	onFocusFile: (path: string | null) => void;
}

/** The folder's rows: a listbox with one tab stop and arrow-key movement. */
const EntryList = forwardRef<HTMLDivElement, EntryListProps>(function EntryList(
	{
		entries,
		chosen,
		chooseOnFocus,
		emptyText,
		onChoose,
		onOpenFile,
		onUp,
		onFocusFile,
	},
	ref,
) {
	// The row that is the list's tab stop: the one the arrow keys last left.
	// (Back to the first row in a new folder: the list is keyed by its path.)
	const [cursor, setCursor] = useState(0);

	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
		const rows = Array.from(
			e.currentTarget.querySelectorAll<HTMLElement>("[role=option]"),
		);
		const index = rows.indexOf(e.target as HTMLElement);
		const entry = entries[index];
		const target = entry ? rowForKey(e.key, index, rows.length - 1) : null;
		if (e.key === "Backspace") onUp();
		// Enter on a folder is the row's own click, which enters it.
		else if (e.key === "Enter" && entry?.kind === "file") onOpenFile(entry);
		else if (target !== null) rows[target]?.focus();
		else return;
		e.preventDefault();
	};

	return (
		<div
			ref={ref}
			role="listbox"
			aria-label="Folder contents"
			style={listStyle}
			onKeyDown={onKeyDown}
		>
			{entries.map((entry, i) => {
				const selected = entry.path === chosen;
				return (
					<button
						key={entry.path}
						type="button"
						role="option"
						aria-selected={selected}
						tabIndex={i === cursor ? 0 : -1}
						title={entry.path}
						onClick={() => onChoose(entry)}
						onDoubleClick={() => entry.kind === "file" && onOpenFile(entry)}
						onFocus={() => {
							setCursor(i);
							if (chooseOnFocus) {
								onFocusFile(entry.kind === "file" ? entry.path : null);
							}
						}}
						className={`flex w-full items-center gap-2 rounded px-2 py-[5px] text-left text-[13px] transition-colors duration-150 ${
							selected
								? "bg-rv-bg-active text-rv-text-primary"
								: "text-rv-text-secondary hover:bg-rv-bg-hover hover:text-rv-text-primary focus-visible:bg-rv-bg-hover focus-visible:text-rv-text-primary"
						}`}
					>
						<EntryIcon kind={entry.kind} />
						<span className="truncate">{entry.name}</span>
					</button>
				);
			})}
			{emptyText && (
				<div style={{ ...dialogHelperTextStyle, padding: "4px 8px" }}>
					{emptyText}
				</div>
			)}
		</div>
	);
});

/** The name a Save writes: what was typed, with the extension if it lacks one. */
function fileNameOf(typed: string, extensions: string[]): string {
	const name = typed.trim();
	return hasExtension(name, extensions) ? name : `${name}.${extensions[0]}`;
}

/** What the list says when the folder has no row to show. */
function emptyNote(
	listing: Listing | null,
	error: string | null,
	extensions: string[],
): string | null {
	if (!listing || error) return null;
	return `No folders or ${extensionList(extensions)} files here.`;
}

/**
 * One request for a path: the folder on show, what is chosen or typed in it,
 * and the answer. The component below only draws this.
 */
function usePick(pick: PendingPick, listDir: ListDir) {
	const { mode, defaultPath, defaultName } = pick.params;
	const extensions = useMemo(
		() => pick.params.extensions ?? ["json"],
		[pick.params.extensions],
	);
	const separator = usePathDialogStore((s) => s.places.pathSeparator);
	const saving = mode === "save";
	const { listing, folder, setFolder, error, go } = useFolderListing(
		listDir,
		defaultPath,
	);
	const [chosen, setChosen] = useState<string | null>(null);
	const [name, setName] = useState(defaultName ?? "roadmap.json");
	// The file name the user was warned exists; a second Save replaces it.
	const [warned, setWarned] = useState<string | null>(null);

	const listRef = useRef<HTMLDivElement>(null);
	const folderRef = useRef<HTMLInputElement>(null);
	const nameRef = useRef<HTMLInputElement>(null);
	// Open starts in the list; so does every folder entered from it.
	const focusList = useRef(!saving);

	const entries = useMemo(
		() => visibleEntries(listing, extensions),
		[listing, extensions],
	);

	// A new folder arrived: nothing in it is chosen yet, and keyboard focus
	// follows a move made from the list (an empty folder has no row to take
	// it, so the path field does). Then the path field shows its end, the
	// folder itself, when the path is longer than the field; after the focus
	// move, because a field that loses focus scrolls back to its start.
	useEffect(() => {
		if (!listing) return;
		setChosen(null);
		const field = folderRef.current;
		if (focusList.current) {
			focusList.current = false;
			const first =
				listRef.current?.querySelector<HTMLElement>("[role=option]");
			(first ?? field)?.focus();
		}
		if (field) field.scrollLeft = field.scrollWidth;
	}, [listing]);

	const goFromList = (path: string | null): void => {
		focusList.current = true;
		go(path);
	};

	const fileName = fileNameOf(name, extensions);
	const exists = entries.some((e) => e.kind === "file" && e.name === fileName);
	const replacing = saving && exists && warned === fileName;
	const answerable = saving ? name.trim() !== "" : chosen !== null;
	const ready = listing !== null && answerable;

	const save = (dir: string): void => {
		if (exists && !replacing) {
			setWarned(fileName);
			return;
		}
		const gap = dir.endsWith(separator) ? "" : separator;
		settlePick(pick, `${dir}${gap}${fileName}`);
	};

	return {
		saving,
		extensions,
		listing,
		folder,
		setFolder,
		error,
		go,
		entries,
		chosen,
		setChosen,
		name,
		fileName,
		replacing,
		ready,
		refs: { listRef, folderRef, nameRef },
		typeName: (typed: string): void => {
			setName(typed);
			setWarned(null);
		},
		confirm: (): void => {
			if (!ready || !listing) return;
			if (saving) save(listing.path);
			else settlePick(pick, chosen);
		},
		/** A click (or Enter) on a row: into a folder, or pick the file. */
		choose: (entry: DirEntry): void => {
			if (entry.kind === "dir") {
				goFromList(entry.path);
				return;
			}
			setChosen(entry.path);
			if (saving) setName(entry.name);
		},
		up: (): void => {
			if (listing?.parent) goFromList(listing.parent);
		},
		/** Enter in the path field. A full file path typed there is an answer
		 *  in itself when opening. */
		submitFolder: (typed: string): void => {
			if (!saving && hasExtension(typed, extensions)) settlePick(pick, typed);
			else goFromList(typed === "" ? null : typed);
		},
	};
}

interface NameRowProps {
	name: string;
	/** Set when a Save would overwrite this file and the user was told so. */
	replaces: string | null;
	onType: (typed: string) => void;
	onEnter: () => void;
}

/** Save only: the file name, and the warning before an overwrite. */
const NameRow = forwardRef<HTMLInputElement, NameRowProps>(function NameRow(
	{ name, replaces, onType, onEnter },
	ref,
) {
	return (
		<>
			<div className="flex items-center gap-2" style={{ marginTop: 12 }}>
				<label htmlFor="rv-path-name" style={labelStyle}>
					File name
				</label>
				<input
					id="rv-path-name"
					ref={ref}
					value={name}
					spellCheck={false}
					autoComplete="off"
					onChange={(e) => onType(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== "Enter") return;
						e.preventDefault();
						onEnter();
					}}
					style={fieldStyle}
				/>
			</div>
			{replaces && (
				<div role="alert" style={dialogErrorTextStyle}>
					{replaces} already exists here. Choose Replace to overwrite it.
				</div>
			)}
		</>
	);
});

function confirmLabel(saving: boolean, replacing: boolean): string {
	if (!saving) return "Open";
	return replacing ? "Replace" : "Save";
}

function PathDialogContent({
	pick,
	listDir,
}: {
	pick: PendingPick;
	listDir: ListDir;
}) {
	const p = usePick(pick, listDir);
	const { listRef, folderRef, nameRef } = p.refs;
	return (
		<Dialog.Content
			aria-modal="true"
			style={contentStyle}
			onOpenAutoFocus={(e) => {
				// Save starts on the name, ready to be typed over; Open waits in
				// the path field until the first listing puts focus in the list.
				e.preventDefault();
				(p.saving ? nameRef : folderRef).current?.focus();
				nameRef.current?.setSelectionRange(0, p.name.lastIndexOf("."));
			}}
		>
			<Dialog.Title style={dialogTitleStyle}>{pick.params.title}</Dialog.Title>
			<Dialog.Description style={dialogDescriptionStyle}>
				Folders and {extensionList(p.extensions)} files on the computer
				RoadRaven runs on.
			</Dialog.Description>

			<FolderBar
				ref={folderRef}
				folder={p.folder}
				parent={p.listing?.parent ?? null}
				onType={p.setFolder}
				onGo={p.go}
				onSubmit={p.submitFolder}
			/>

			<EntryList
				key={p.listing?.path}
				ref={listRef}
				entries={p.entries}
				chosen={p.chosen}
				chooseOnFocus={!p.saving}
				emptyText={
					p.entries.length === 0
						? emptyNote(p.listing, p.error, p.extensions)
						: null
				}
				onChoose={p.choose}
				onOpenFile={(entry) =>
					p.saving ? p.choose(entry) : settlePick(pick, entry.path)
				}
				onUp={p.up}
				onFocusFile={p.setChosen}
			/>

			{p.error && (
				<div role="alert" style={dialogErrorTextStyle}>
					{p.error}
				</div>
			)}

			{p.saving && (
				<NameRow
					ref={nameRef}
					name={p.name}
					replaces={p.replacing ? p.fileName : null}
					onType={p.typeName}
					onEnter={p.confirm}
				/>
			)}

			<div style={dialogButtonRowStyle}>
				<button
					type="button"
					onClick={() => settlePick(pick, null)}
					style={dialogSecondaryButtonStyle}
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={!p.ready}
					onClick={p.confirm}
					style={{ ...dialogPrimaryButtonStyle, opacity: p.ready ? 1 : 0.5 }}
				>
					{confirmLabel(p.saving, p.replacing)}
				</button>
			</div>
		</Dialog.Content>
	);
}

/**
 * The tab's open / save dialog (browser mode): a path field over a listing of
 * the host's folder (`browser.listDir`). Mounted once beside the app; it
 * opens for the first path asked for in pathDialogStore. Escape, Cancel and a
 * click outside all answer "cancelled".
 */
export function PathDialog({ listDir }: { listDir: ListDir }) {
	const pick = usePathDialogStore((s) => s.picks[0] ?? null);
	return (
		<Dialog.Root
			open={pick !== null}
			onOpenChange={(open) => {
				if (!open && pick) settlePick(pick, null);
			}}
		>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-[10001] bg-black/60" />
				{pick && (
					<PathDialogContent key={pick.id} pick={pick} listDir={listDir} />
				)}
			</Dialog.Portal>
		</Dialog.Root>
	);
}
