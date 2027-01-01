import { useCallback, useEffect, useRef, useState } from "react";
import { checkOf } from "../../../../../packages/core/src/check";
import { readGitLink } from "../../../../../packages/core/src/gitLink";
import {
	defaultStatusFor,
	statusListOf,
} from "../../../../../packages/core/src/statusCategory";
import { useEditModeFocus } from "../hooks/useEditModeFocus";
import { COPY_NOTES_LABEL, NOTES_COPIED_LABEL } from "../lib/domContract";
import { changeStatus } from "../lib/proofGate";
import { useRoadmapStore } from "../store/roadmapStore";
import { useUiStore } from "../store/uiStore";
import { CheckSection } from "./CheckSection";
import { IntegrationZone } from "./IntegrationZone";
import { LinkSection } from "./LinkSection";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { MenuSelect } from "./MenuSelect";
import { MetadataEditor } from "./MetadataEditor";
import { NotesEditor } from "./NotesEditor";
import { ResizeHandle } from "./ResizeHandle";
import { statusLabelOf, useStatusColors } from "./RoadmapNode";

const FLASH_MS = 2000;

type EditableField =
	| "title"
	| "status"
	| "type"
	| "link"
	| "metadata"
	| "notes";

function SavedFlash({ visible }: { visible: boolean }) {
	if (!visible) return null;
	return (
		<span
			role="status"
			aria-live="polite"
			className="inline-flex items-center text-rv-status-completed text-[11px] motion-safe:animate-[fadeIn_150ms_ease-out]"
		>
			<svg
				width="10"
				height="10"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="3"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<polyline points="20 6 9 17 4 12" />
			</svg>
			<span className="ml-1">saved</span>
		</span>
	);
}

interface SidePanelProps {
	isOpen: boolean;
	onClose: () => void;
}

function formatDate(dateStr: string | undefined): string {
	if (!dateStr) return "N/A";
	try {
		const d = new Date(dateStr);
		if (Number.isNaN(d.getTime())) return "N/A";
		return d.toLocaleDateString(undefined, {
			year: "numeric",
			month: "short",
			day: "numeric",
		});
	} catch {
		return "N/A";
	}
}

/** Header button: copies the node's raw notes markdown (not the rendered text). */
function CopyNotesButton({ notes }: { notes: string }) {
	const [copied, setCopied] = useState(false);
	const label = copied ? NOTES_COPIED_LABEL : COPY_NOTES_LABEL;
	const handleClick = async () => {
		await navigator.clipboard.writeText(notes);
		setCopied(true);
		setTimeout(() => setCopied(false), 1000);
	};
	return (
		<button
			className="flex items-center justify-center w-7 h-7 rounded-[6px] text-rv-text-tertiary hover:bg-rv-bg-hover hover:text-rv-text-primary transition-colors duration-150 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-rv-text-tertiary"
			type="button"
			onClick={handleClick}
			disabled={notes.trim() === ""}
			aria-label={label}
			title={label}
		>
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
			>
				{copied ? (
					<polyline points="20 6 9 17 4 12" />
				) : (
					<>
						<rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
						<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
					</>
				)}
			</svg>
		</button>
	);
}

export function SidePanel({ isOpen, onClose }: SidePanelProps) {
	const selectedNodeId = useRoadmapStore((s) => s.selectedNodeId);
	const nodeIndex = useRoadmapStore((s) => s.nodeIndex);
	useRoadmapStore((s) => s.statusTick);
	useRoadmapStore((s) => s.dataKey);
	const schema = useRoadmapStore((s) => s.schema);
	const selectedNode = selectedNodeId
		? nodeIndex.get(selectedNodeId)
		: undefined;

	// A shared roadmap: no way into editing, and nothing about empty fields,
	// which the sender may have left out (src/mainview/view).
	const readOnly = useUiStore((s) => s.readOnly);

	const [width, setWidth] = useState(340);
	const [copied, setCopied] = useState(false);
	const [isEditing, setIsEditing] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const cancellingRef = useRef(false);
	const [flashedFields, setFlashedFields] = useState<Set<EditableField>>(
		() => new Set(),
	);
	const flashTimersRef = useRef<
		Map<EditableField, ReturnType<typeof setTimeout>>
	>(new Map());

	const flash = useCallback((field: EditableField) => {
		const existing = flashTimersRef.current.get(field);
		if (existing) clearTimeout(existing);
		setFlashedFields((prev) => {
			if (prev.has(field)) return prev;
			const next = new Set(prev);
			next.add(field);
			return next;
		});
		const timer = setTimeout(() => {
			flashTimersRef.current.delete(field);
			setFlashedFields((prev) => {
				if (!prev.has(field)) return prev;
				const next = new Set(prev);
				next.delete(field);
				return next;
			});
		}, FLASH_MS);
		flashTimersRef.current.set(field, timer);
	}, []);

	useEffect(() => {
		return () => {
			for (const t of flashTimersRef.current.values()) clearTimeout(t);
			flashTimersRef.current.clear();
		};
	}, []);

	const maxWidth =
		typeof window !== "undefined" ? Math.floor(window.innerWidth * 0.5) : 480;

	// Reset edit mode + draft when the selected node changes. Watching the id
	// (not the title) means switching to a different node always resets, even
	// if the new node happens to share the previous title. We intentionally
	// don't depend on selectedNode.title — re-seeding the draft on every title
	// mutation would clobber the user's in-progress typing.
	// biome-ignore lint/correctness/useExhaustiveDependencies: see comment above.
	useEffect(() => {
		setIsEditing(false);
		setTitleDraft(selectedNode?.title ?? "");
	}, [selectedNodeId]);

	useEffect(() => {
		if (!isEditing) return;
		const handler = (e: KeyboardEvent) => {
			// An open MenuSelect's Escape only closes the menu (Radix marks it handled).
			if (e.key === "Escape" && !e.defaultPrevented) {
				cancellingRef.current = true;
				setIsEditing(false);
				setTitleDraft(selectedNode?.title ?? "");
			}
		};
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [isEditing, selectedNode?.title]);

	// The `E` shortcut, the caret it puts in the title, and the focus it hands
	// back when edit mode closes (v0.8.1 Phase 5). All of it lives in the hook
	// so this component keeps one call rather than another three branches.
	const { titleInputRef, beginEdit } = useEditModeFocus({
		isOpen,
		hasNode: !!selectedNode,
		isEditing,
		setIsEditing,
	});

	const handleCopyId = useCallback(async () => {
		if (!selectedNode) return;
		await navigator.clipboard.writeText(selectedNode.id);
		setCopied(true);
		setTimeout(() => setCopied(false), 1000);
	}, [selectedNode]);

	const handleTitleCommit = useCallback(() => {
		if (cancellingRef.current) {
			cancellingRef.current = false;
			return;
		}
		if (!selectedNode) return;
		const trimmed = titleDraft.trim();
		if (trimmed && trimmed !== selectedNode.title) {
			useRoadmapStore.getState().renameNode(selectedNode.id, trimmed);
			flash("title");
		}
	}, [titleDraft, selectedNode, flash]);

	const handleStatusChange = useCallback(
		(next: string) => {
			if (!selectedNode) return;
			void changeStatus(selectedNode.id, next);
			flash("status");
		},
		[selectedNode, flash],
	);

	const handleTypeChange = useCallback(
		(next: string) => {
			if (!selectedNode) return;
			useRoadmapStore.getState().updateNodeType(selectedNode.id, next);
			flash("type");
		},
		[selectedNode, flash],
	);

	const handleMetadataChange = useCallback(
		(next: Record<string, unknown>) => {
			if (!selectedNode) return;
			useRoadmapStore.getState().updateNodeMetadata(selectedNode.id, next);
			flash("metadata");
		},
		[selectedNode, flash],
	);

	const handleNotesPersist = useCallback(
		(id: string, content: string) => {
			useRoadmapStore.getState().updateNodeNotes(id, content);
			flash("notes");
		},
		[flash],
	);

	const status = selectedNode?.status ?? defaultStatusFor(schema ?? {}, "open");
	const colors = useStatusColors(status);
	// The roadmap's statuses in config order (the built-in four without one),
	// plus the node's own status while the list does not declare it.
	const statuses = statusListOf(schema ?? {}).map((s) => ({
		value: s.id,
		label: s.label ?? s.id,
	}));
	if (!statuses.some((s) => s.value === status))
		statuses.push({ value: status, label: statusLabelOf(schema, status) });
	const types = schema?.typeConfig ?? [];
	const metadata = selectedNode?.metadata ?? {};

	return (
		<aside
			className="[grid-area:panel] bg-rv-bg-panel border-l border-rv-border z-[50] overflow-hidden flex flex-col relative"
			style={{
				width: isOpen ? width : 0,
				transitionProperty: "width",
				transitionDuration: "200ms",
				transitionTimingFunction: "ease-out",
				boxShadow: isOpen ? "var(--rv-shadow-panel)" : "none",
			}}
			// biome-ignore lint/a11y/noRedundantRoles: plan requires explicit role="complementary" for accessibility contract
			role="complementary"
			aria-label="Node details"
		>
			{isOpen && (
				<ResizeHandle
					onResize={setWidth}
					minWidth={320}
					maxWidth={maxWidth}
					currentWidth={width}
				/>
			)}

			<div className="flex items-center justify-between min-h-[52px] px-4 py-3.5 border-b border-rv-border shrink-0">
				<div className="flex items-center gap-2 min-w-0">
					<span className="text-[14px] font-semibold text-rv-text-primary whitespace-nowrap">
						<PanelTitle />
					</span>
					{isEditing && (
						<span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-rv-text-secondary">
							Editing
						</span>
					)}
				</div>
				<div className="flex items-center gap-1 shrink-0">
					{selectedNode && !isEditing && (
						<CopyNotesButton notes={selectedNode.notes ?? ""} />
					)}
					{selectedNode && !isEditing && !readOnly && (
						<button
							className="flex items-center justify-center w-7 h-7 rounded-[6px] text-rv-text-tertiary hover:bg-rv-bg-hover hover:text-rv-text-primary transition-colors duration-150"
							type="button"
							onClick={beginEdit}
							aria-label="Edit node"
							title="Edit node (E)"
							// Where F6 lands when it switches into this panel: the
							// panel's primary action, not the resize grip that
							// happens to come first in the DOM (lib/focusHandoff.ts).
							data-panel-focus=""
						>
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
							>
								<path d="M12 20h9" />
								<path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
							</svg>
						</button>
					)}
					<button
						className="flex items-center justify-center w-7 h-7 rounded-[6px] text-rv-text-tertiary hover:bg-rv-bg-hover hover:text-rv-text-primary transition-colors duration-150"
						type="button"
						onClick={onClose}
						aria-label="Close panel"
						data-panel-focus={readOnly ? "" : undefined}
					>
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
						>
							<line x1="18" y1="6" x2="6" y2="18" />
							<line x1="6" y1="6" x2="18" y2="18" />
						</svg>
					</button>
				</div>
			</div>

			{/* tabIndex=0 makes the scrollable region keyboard-accessible
			    (WCAG 2.1.1, axe scrollable-region-focusable, D-20 PACK-06). */}
			<div
				className="flex-1 p-4 overflow-y-auto"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region must be focusable for keyboard scroll (WCAG 2.1.1).
				tabIndex={0}
			>
				{selectedNode ? (
					<>
						<FieldLabel flashing={flashedFields.has("title")}>TITLE</FieldLabel>
						{isEditing ? (
							<input
								ref={titleInputRef}
								type="text"
								value={titleDraft}
								onChange={(e) => setTitleDraft(e.target.value)}
								onBlur={handleTitleCommit}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										handleTitleCommit();
										setIsEditing(false);
									}
								}}
								aria-label="Title"
								// The Edit button is gone while editing, so the
								// pane switch lands on the field it opened.
								data-panel-focus=""
								className="w-full text-[14px] font-semibold text-rv-text-primary bg-rv-bg-input border border-rv-border rounded-[6px] px-2 py-1 mb-4 focus:border-rv-border-focus outline-none"
							/>
						) : (
							// biome-ignore lint/a11y/useKeyWithClickEvents: preview-to-edit entry parallels the explicit [E] button in header; no new keyboard path needed.
							<h2
								className="text-[14px] font-semibold text-rv-text-primary mb-4 cursor-text hover:bg-rv-bg-hover rounded px-1 -mx-1"
								onClick={beginEdit}
							>
								{selectedNode.title}
							</h2>
						)}

						<FieldLabel flashing={flashedFields.has("status")}>
							STATUS
						</FieldLabel>
						{isEditing ? (
							<MenuSelect
								label="Status"
								value={status}
								options={statuses}
								onChange={handleStatusChange}
								className="w-full text-[12px] text-rv-text-primary bg-rv-bg-input border border-rv-border rounded-[6px] px-2 py-1 mb-4 focus:border-rv-border-focus outline-none"
							/>
						) : (
							<div className="flex items-center gap-2 px-2.5 py-1.5 bg-rv-bg-input border border-rv-border rounded-[6px] mb-4">
								<span
									className="w-2 h-2 rounded-full"
									style={{ backgroundColor: colors.ink }}
								/>
								<span className="text-[12px] text-rv-text-primary">
									{statusLabelOf(schema, status)}
								</span>
							</div>
						)}

						<KnownField known={selectedNode.type}>
							<FieldLabel flashing={flashedFields.has("type")}>TYPE</FieldLabel>
							{isEditing ? (
								types.length > 0 ? (
									<MenuSelect
										label="Type"
										value={selectedNode.type ?? ""}
										options={[
											{ value: "", label: "(none)" },
											...types.map((t) => ({ value: t.id, label: t.label })),
										]}
										onChange={handleTypeChange}
										className="w-full text-[12px] text-rv-text-primary bg-rv-bg-input border border-rv-border rounded-[6px] px-2 py-1 mb-4 focus:border-rv-border-focus outline-none"
									/>
								) : (
									<input
										type="text"
										value={selectedNode.type ?? ""}
										onChange={(e) => handleTypeChange(e.target.value)}
										aria-label="Type"
										placeholder="type (freeform)"
										className="w-full text-[12px] text-rv-text-primary bg-rv-bg-input border border-rv-border rounded-[6px] px-2 py-1 mb-4 focus:border-rv-border-focus outline-none"
									/>
								)
							) : (
								<div className="mb-4">
									<span className="inline-block px-2.5 py-[3px] text-[11px] font-semibold rounded-[4px] bg-rv-accent-muted text-rv-accent">
										{selectedNode.type ?? "Unknown"}
									</span>
								</div>
							)}
						</KnownField>

						<KnownField known={selectedNode.createdAt}>
							<FieldLabel>CREATED</FieldLabel>
							<MetaRow
								label="Date"
								value={formatDate(selectedNode.createdAt)}
							/>
						</KnownField>

						<KnownField known={selectedNode.updatedAt}>
							<FieldLabel>UPDATED</FieldLabel>
							<MetaRow
								label="Date"
								value={formatDate(selectedNode.updatedAt)}
							/>
						</KnownField>

						<KnownField known={false}>
							<FieldLabel>ID</FieldLabel>
							<div className="flex items-center gap-2 mb-4">
								<span className="text-[12px] text-rv-text-secondary font-mono">
									{selectedNode.id}
								</span>
								<button
									className="flex items-center justify-center w-5 h-5 rounded-[4px] hover:bg-rv-bg-hover hover:text-rv-accent transition-colors duration-150 text-rv-text-tertiary"
									type="button"
									aria-label={copied ? "Node ID copied" : "Copy node ID"}
									onClick={handleCopyId}
								>
									{copied ? (
										<svg
											aria-hidden="true"
											width="12"
											height="12"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											strokeWidth="2"
											strokeLinecap="round"
											strokeLinejoin="round"
										>
											<polyline points="20 6 9 17 4 12" />
										</svg>
									) : (
										<svg
											aria-hidden="true"
											width="12"
											height="12"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											strokeWidth="2"
											strokeLinecap="round"
											strokeLinejoin="round"
										>
											<rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
											<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
										</svg>
									)}
								</button>
							</div>
						</KnownField>

						<KnownField known={readGitLink(selectedNode)}>
							<FieldLabel flashing={flashedFields.has("link")}>LINK</FieldLabel>
							<LinkSection
								key={selectedNode.id}
								node={selectedNode}
								isEditing={isEditing}
								onCommitted={() => flash("link")}
							/>
						</KnownField>

						<KnownField known={checkOf(selectedNode)}>
							<FieldLabel>CHECK</FieldLabel>
							<CheckSection
								key={`check-${selectedNode.id}`}
								node={selectedNode}
								isEditing={isEditing}
							/>
						</KnownField>

						<KnownField known={Object.keys(metadata).length > 0}>
							<FieldLabel flashing={flashedFields.has("metadata")}>
								METADATA
							</FieldLabel>
							{isEditing ? (
								<div className="mb-4">
									<MetadataEditor
										key={selectedNode.id}
										metadata={metadata}
										onChange={handleMetadataChange}
									/>
								</div>
							) : Object.keys(metadata).length > 0 ? (
								<div className="mb-4 flex flex-col gap-1">
									{Object.entries(metadata).map(([k, v]) => (
										<MetaRow
											key={k}
											label={k}
											value={typeof v === "string" ? v : JSON.stringify(v)}
										/>
									))}
								</div>
							) : (
								<p className="text-[13px] text-rv-text-tertiary mb-4">
									No metadata for this node.
								</p>
							)}
						</KnownField>

						<KnownField known={false}>
							<div className="h-px bg-rv-border my-4" />

							{/* Integration zone — D-16, PLUG-05 (Plan 04-03) */}
							<IntegrationZone nodeId={selectedNodeId} />
						</KnownField>

						<KnownField known={selectedNode.notes}>
							<div className="h-px bg-rv-border my-4" />

							{isEditing ? (
								<NotesEditor
									nodeId={selectedNode.id}
									notes={selectedNode.notes ?? ""}
									onPersist={handleNotesPersist}
									panelWidth={width}
								/>
							) : (
								<>
									<FieldLabel flashing={flashedFields.has("notes")}>
										NOTES
									</FieldLabel>
									{selectedNode.notes ? (
										<MarkdownRenderer content={selectedNode.notes} />
									) : (
										<p className="text-[13px] leading-[1.7] text-rv-text-tertiary">
											No notes for this node.
										</p>
									)}
								</>
							)}
						</KnownField>
					</>
				) : (
					<p className="text-[13px] text-rv-text-tertiary">
						Select a node to view details.
					</p>
				)}
			</div>
		</aside>
	);
}

/** "Node" means nothing to somebody who only looks at a shared roadmap. */
function PanelTitle() {
	return useUiStore((s) => s.readOnly) ? "Card details" : "Node Details";
}

/**
 * A field of the panel. A shared roadmap shows it only when it holds
 * something: the sender may have left it out, so "none" would be a guess.
 */
function KnownField({
	known,
	children,
}: {
	known: unknown;
	children: React.ReactNode;
}) {
	const readOnly = useUiStore((s) => s.readOnly);
	return readOnly && !known ? null : children;
}

function FieldLabel({
	children,
	flashing = false,
}: {
	children: React.ReactNode;
	flashing?: boolean;
}) {
	return (
		<div className="flex items-center gap-2 mb-1.5">
			<span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-rv-text-tertiary">
				{children}
			</span>
			<SavedFlash visible={flashing} />
		</div>
	);
}

function MetaRow({ label, value }: { label: string; value: string }) {
	return (
		<div className="flex items-center gap-2 mb-4">
			<span className="text-[12px] text-rv-text-tertiary">{label}</span>
			<span className="text-[12px] text-rv-text-secondary">{value}</span>
		</div>
	);
}
