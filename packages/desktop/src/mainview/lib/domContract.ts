/**
 * DOM attribute names the a11y suites select on (v0.8.3 Phase 2, design
 * rule 5). Components render these; `tests/a11y/*` builds its selectors from
 * them, so a rename fails to compile instead of silently matching nothing.
 *
 * Dependency-free on purpose: Playwright loads this file outside Vite, so it
 * must import nothing that reaches a store, `../rpc` or `electrobun/*`. The
 * core package is neither, so its status helpers are fine.
 */

import { statusListOf } from "../../../../../packages/core/src/statusCategory";

/** Node card: value is the node id (RoadmapNode.tsx). */
export const NODE_CARD_ATTR = "data-source-id";
/** `"true"` on the keyboard-focused card (RoadmapNode.tsx). */
export const NODE_FOCUSED_ATTR = "data-focused";
/** `"node"` on the card, marking it a node surface for theme rules. */
export const NODE_SURFACE_ATTR = "data-rv-surface";
/** Save-state dot in the top-bar document chip (DocumentChip.tsx). */
export const SAVE_STATE_ATTR = "data-save-state";

// -- Side panel Copy notes button (fix/side-panel-copy) ----------------------
// Rendered by SidePanel.tsx; read by tests/unit/ui/SidePanel.edit-mode.test.tsx
// and tests/ui/keyboard-routing.spec.ts.

/** `aria-label` / title of the header button that copies the raw notes. */
export const COPY_NOTES_LABEL = "Copy notes";
/** Same button for about a second after a successful copy. */
export const NOTES_COPIED_LABEL = "Notes copied";

// -- Collapse chevron (v0.8.4 Phase 0) --------------------------------------
// Rendered by RoadmapNode.tsx; read by nodeCollapse.ts and
// tests/ui/canvas-comfort.spec.ts.

/** Chevron `aria-label` when the subtree is expanded (next click collapses it). */
export const CHEVRON_COLLAPSE_LABEL = "Collapse subtree";
/** Chevron `aria-label` when the subtree is collapsed (next click expands it). */
export const CHEVRON_EXPAND_LABEL = "Expand subtree";

// -- Theme editor (v0.8.3 Phase 5) ------------------------------------------
// Rendered by PreferencesDialog.tsx and components/ThemeEditor/*; selected
// on by tests/unit/ui/ThemeEditor.test.tsx and tests/a11y/editor.spec.ts.

/** Preferences → Theme row: opens the editor (a built-in is duplicated first). */
export const EDIT_THEME_LABEL = "Edit…";
/** The duplicate-name prompt's input label and submit button. */
export const THEME_NAME_LABEL = "New theme name";
export const CREATE_THEME_LABEL = "Create";

/** `aria-label` of the editor dialog. */
export const EDITOR_DIALOG_LABEL = "Theme editor";
export const EDITOR_HIDE_LABEL = "Hide";
export const EDITOR_PEEK_LABEL = "Peek at the canvas (hold)";
export const EDITOR_CLOSE_LABEL = "Close theme editor";
export const EDITOR_ADVANCED_LABEL = "Advanced";
export const EDITOR_RESET_LABEL = "Reset to derived";
export const EDITOR_DERIVED_TAG = "derived";
export const EDITOR_SUGGEST_FIX_LABEL = "Suggest fix";
export const EDITOR_DISCARD_LABEL = "Discard changes";
export const EDITOR_KEEP_EDITING_LABEL = "Keep editing";
/** The floating pill the dialog collapses to; its text is the accessible name. */
export const EDITOR_PILL_TESTID = "theme-editor-pill";
export function editorPillLabel(themeName: string): string {
	return `Editing ${themeName} — Show`;
}
/** `aria-label` of a field's native colour picker. */
export function editorSwatchLabel(fieldLabel: string): string {
	return `${fieldLabel} swatch`;
}
/** On a field's wrapper and on its text input: value is the `--rv-*` token. */
export const EDITOR_FIELD_ATTR = "data-token";
/** One contrast chip; `data-pair` is the pair id, `data-status` pass/warn/fail. */
export const EDITOR_CHIP_TESTID = "theme-editor-chip";
export const EDITOR_CHIP_PAIR_ATTR = "data-pair";
export const EDITOR_CHIP_STATUS_ATTR = "data-status";
/** Header line: "N required failures · M advisory". */
export const EDITOR_COUNTS_TESTID = "theme-editor-counts";
/** Header line: "Saved · just now" / "Saving…" / "Could not save: …". */
export const EDITOR_SAVE_STATUS_TESTID = "theme-editor-save-status";

// -- Theme picker: delete a user theme (v0.8.3 Phase 7, D-11) ---------------
// Rendered by ThemePicker.tsx; selected on by tests/unit/ui/ThemePicker.test.tsx
// and tests/a11y/editor.spec.ts.

/** `aria-label` of the "×" after a user theme's row in the picker menu. */
export function deleteThemeLabel(themeName: string): string {
	return `Delete theme ${themeName}`;
}
/** Title (accessible name) of the confirm dialog the "×" opens. */
export function deleteThemeTitle(themeName: string): string {
	return `Delete theme "${themeName}"?`;
}
export const DELETE_THEME_CONFIRM_LABEL = "Delete";
export const DELETE_THEME_CANCEL_LABEL = "Cancel";

// -- Node card visuals (v0.8.4 Phase 1) --------------------------------------
// Rendered by RoadmapNode.tsx; read by index.css (the in-progress scale),
// tests/unit/ui/RoadmapNode.visuals.test.tsx, tests/ui/canvas-comfort.spec.ts,
// tests/a11y/contrastSampler.ts and scripts/screenshots/*.

/** On the card: value is the live node status (`in-progress`, ...). */
export const NODE_STATUS_ATTR = "data-status";
/**
 * On the card: the status category (open, active, waiting, done); index.css
 * gives every active card its emphasis through it.
 */
export const NODE_STATUS_CATEGORY_ATTR = "data-status-category";
/** On the status ribbon across the card's top-right corner. */
export const NODE_RIBBON_ATTR = "data-ribbon";
/** On the in-progress progress line (`n / m done`, `last event Xs ago`). */
export const NODE_PROGRESS_ATTR = "data-progress";
/** On the node-type chip left of the status badge. */
export const NODE_TYPE_CHIP_ATTR = "data-type-chip";
/** On the plugin attribution badge: value is the plugin id (`claude-code`, ...). */
export const NODE_PLUGIN_ATTR = "data-plugin-id";

// -- Layout knobs popover (v0.8.4 Phase 2) -----------------------------------
// Rendered by LayoutKnobsPopover.tsx (trigger lives in TopBar.tsx); selected
// on by tests/unit/ui and tests/ui/canvas-comfort.spec.ts.

/** `aria-label` of the button in the top bar that opens the popover. */
export const LAYOUT_KNOBS_TRIGGER_LABEL = "Layout options";
/** `aria-label` of the sibling-gap range input. */
export const KNOB_SIBLING_GAP_LABEL = "Sibling gap";
/** `aria-label` of the depth-gap range input. */
export const KNOB_DEPTH_GAP_LABEL = "Depth gap";
/** Accessible name of the density radio group. */
export const KNOB_DENSITY_LABEL = "Card density";
/** Label of the button that restores the three knobs to their defaults. */
export const KNOB_RESET_LABEL = "Reset";

// -- Custom layout (v0.8.4 Phase 3) -------------------------------------------
// Rendered by LayoutKnobsPopover.tsx and Canvas.tsx; written during a drag by
// hooks/useNodeDrag.ts; read by index.css, tests/unit/hooks/useNodeDrag.test.tsx
// and tests/ui/canvas-comfort.spec.ts (+ helpers/canvasGestures.ts).

/** Label of the popover checkbox that lets the user drag cards. */
export const CUSTOM_LAYOUT_LABEL = "Custom layout";
/** Label of the button that clears the current orientation's card offsets. */
export const RESET_POSITIONS_LABEL = "Reset positions";
/** `"true"` on the card while it is being dragged (cursor/shadow rule). */
export const NODE_DRAGGING_ATTR = "data-dragging";
/** On each card's foreignObject while custom layout is on: value is the node id. */
export const NODE_OFFSET_ATTR = "data-node-offset";
/** Class on the connector path INTO `targetId` (react-d3-tree pathClassFunc). */
export function linkClassFor(targetId: string): string {
	return `rv-link-to-${targetId}`;
}
/** Class on every connector path OUT OF `sourceId` (to its children). */
export function linkFromClassFor(sourceId: string): string {
	return `rv-link-from-${sourceId}`;
}

// -- Store-owned collapse (v0.8.4 Phase 4) ------------------------------------
// Rendered by ContextMenu.tsx (canvas-empty menu) and RoadmapNode.tsx (the
// chevron); selected on by tests/unit/ui/ContextMenu.test.tsx,
// tests/unit/ui/components.test.tsx and tests/ui/canvas-comfort.spec.ts.

/** The one chevron button a node card renders, whichever label it carries. */
export const CHEVRON_SELECTOR = 'button[aria-label$="subtree"]';
/** Canvas-empty menu item that expands every subtree. */
export const EXPAND_ALL_LABEL = "Expand all";
/** Canvas-empty menu item that collapses every node that has children. */
export const COLLAPSE_ALL_LABEL = "Collapse all";
/** Canvas-empty menu item: collapse the nodes at `depth` (root is depth 0). */
export function collapseToDepthLabel(depth: number): string {
	return `Collapse to depth ${depth}`;
}

// -- Structure keys (v0.8.4 Phase 5) -----------------------------------------
// Rendered by ContextMenu.tsx (Indent/Outdent items); read by
// useKeyboardRouter.ts (Alt+arrow indent/outdent, 1-4 status hotkeys) and
// selected on by tests/unit/ui/ContextMenu.test.tsx,
// tests/unit/hooks/useKeyboardRouter.test.ts and tests/ui/canvas-comfort.spec.ts.

/** Context-menu item: make the focused node the last child of its previous sibling. */
export const INDENT_LABEL = "Indent";
/** Context-menu item: move the focused node out to right after its parent. */
export const OUTDENT_LABEL = "Outdent";

/**
 * `1`-`9` set node status: the nth entry of the open roadmap's status list
 * (the built-in four without statusConfig). Undefined past the list's end.
 */
export function statusForHotkey(
	schema: Parameters<typeof statusListOf>[0],
	key: string,
): string | undefined {
	if (!/^[1-9]$/.test(key)) return undefined;
	return statusListOf(schema)[Number(key) - 1]?.id;
}

// -- Undo / redo (v0.8.4 Phase 6) ---------------------------------------------
// Rendered by ContextMenu.tsx (canvas-empty menu); selected on by
// tests/unit/ui/ContextMenu.test.tsx.

/** Canvas-empty menu item: undo the last edit (Ctrl+Z). */
export const UNDO_LABEL = "Undo";
/** Canvas-empty menu item: redo the last undone edit (Ctrl+Y / Ctrl+Shift+Z). */
export const REDO_LABEL = "Redo";

// -- Structure keys (v0.8.4 Phase 7 UAT-3; one table since Phase 8) -----------
// The single source for the indent/outdent/move key bindings AND their menu
// hints: useKeyboardRouter.ts matches `key` (Alt for indent/outdent,
// Ctrl/Cmd for move), ContextMenu.tsx renders `hint`, keyed by the store's
// `layoutOrientation`. Indent follows the child (inward) direction, move the
// sibling axis. Selected on by tests/unit/hooks/useKeyboardRouter.test.ts and
// tests/unit/ui/ContextMenu.test.tsx.

const ARROW_GLYPHS = {
	ArrowUp: "↑",
	ArrowDown: "↓",
	ArrowLeft: "←",
	ArrowRight: "→",
} as const;

type StructureKey = { key: keyof typeof ARROW_GLYPHS; hint: string };

function bind(modifier: "Alt" | "Ctrl", key: StructureKey["key"]) {
	return { key, hint: `${modifier}+${ARROW_GLYPHS[key]}` };
}

/** Key bindings and menu hints for indent/outdent/move, by layout orientation. */
export const STRUCTURE_KEYS: Record<
	"TB" | "LR",
	Record<"indent" | "outdent" | "moveUp" | "moveDown", StructureKey>
> = {
	TB: {
		indent: bind("Alt", "ArrowDown"),
		outdent: bind("Alt", "ArrowUp"),
		moveUp: bind("Ctrl", "ArrowLeft"),
		moveDown: bind("Ctrl", "ArrowRight"),
	},
	LR: {
		indent: bind("Alt", "ArrowRight"),
		outdent: bind("Alt", "ArrowLeft"),
		moveUp: bind("Ctrl", "ArrowUp"),
		moveDown: bind("Ctrl", "ArrowDown"),
	},
};

// -- Self-update (v0.8.5 Phase 2) ---------------------------------------------
// Rendered by UpdateAvailableDialog.tsx, UpdatePill.tsx and the About section
// of PreferencesDialog.tsx; selected on by their unit tests.

/** Prompt title is `${UPDATE_DIALOG_TITLE_PREFIX} <version> is available`. */
export const UPDATE_DIALOG_TITLE_PREFIX = "RoadRaven";
export const UPDATE_LATER_LABEL = "Later";
export const UPDATE_DOWNLOAD_LABEL = "Download";
export const UPDATE_CHECK_LABEL = "Check for updates";
export const UPDATE_RESTART_LABEL = "Restart to update";
export const UPDATE_AUTOCHECK_LABEL = "Check for updates when RoadRaven starts";
/** Status-bar pill, rendered while an update downloads and once it is ready. */
export const UPDATE_PILL_TESTID = "update-pill";
/** Preferences › About status line. */
export const UPDATE_STATUS_TESTID = "update-status";
/** v0.8.7 update card: the download-phase "Hide" and the error-phase "Close". */
export const UPDATE_HIDE_LABEL = "Hide";
export const UPDATE_CLOSE_LABEL = "Close";
/** The update card's download progress bar (`role="progressbar"`). */
export const UPDATE_PROGRESS_TESTID = "update-progress";

// -- MenuSelect dropdowns (v0.9.0 Windows review) ----------------------------
// Rendered by MenuSelect.tsx; read by useKeyboardRouter.ts and
// tests/unit/ui/MenuSelect.test.tsx.

/**
 * A focused menu-button trigger. Radix DropdownMenu sets this on every
 * Trigger (MenuSelect, FileMenu, the layout knobs), ThemePicker sets it by
 * hand. The keyboard router stands down while one holds DOM focus, so
 * Enter / Space / ArrowDown open the menu instead of editing the canvas.
 */
export const MENU_TRIGGER_SELECTOR = '[aria-haspopup="menu"]';
/** The ✓ shown on MenuSelect's checked option. */
export const MENU_SELECT_CHECK_TESTID = "menu-select-check";

// -- Branch / pull request link (v0.9.3) --------------------------------------
// Rendered by LinkSection.tsx (side panel) and NodeGitChip.tsx (card); read by
// tests/unit/ui/LinkSection.test.tsx, tests/unit/ui/NodeGitChip.test.tsx and
// tests/ui/git-link.spec.ts.

/** Accessible name of the side panel's Link section (`role="region"`). */
export const LINK_SECTION_LABEL = "Link";
/** `aria-label` of the side panel's link inputs, and of Unlink. */
export const LINK_PR_LABEL = "Pull request";
export const LINK_BRANCH_LABEL = "Branch";
export const LINK_UNLINK_LABEL = "Unlink";
/** Muted text next to the Branch label (not part of its `aria-label`). */
export const LINK_BRANCH_OPTIONAL = "optional";
export const LINK_PR_PLACEHOLDER = "Paste the GitHub link or type 209";
export const LINK_BRANCH_PLACEHOLDER = "feat/my-change";
/** A pull request without its repository cannot be opened: read mode and card. */
export const LINK_PR_OPEN_HINT =
	"Paste the pull request link to open it from here.";
/** Why a link field's value was refused, shown under that field. */
export const LINK_FIELD_ERRORS = {
	branch: "Branch name cannot contain spaces.",
	pr: "Paste a GitHub pull request link or type its number.",
} as const;
/** On the card's link line: the `#209` pill or the branch name. */
export const NODE_GIT_CHIP_ATTR = "data-git-chip";
/** `aria-label` of the card pill and the side panel row that open the pull request. */
export function openPullRequestLabel(repo: string, pr: number): string {
	return `Open pull request #${pr} of ${repo} on GitHub`;
}

// -- Node checks and proof ----------------------------------------------------
// Rendered by CheckSection.tsx (side panel), NodeProofBadge.tsx (card),
// ProofPill.tsx (status bar) and UnprovenDialog.tsx; read by
// tests/unit/ui/proof.test.tsx and tests/ui/node-proof.spec.ts.

/** Accessible name of the side panel's Check section (`role="region"`). */
export const CHECK_SECTION_LABEL = "Check";
/** On the card's proof line; its value is the check's state. */
export const NODE_PROOF_ATTR = "data-proof";
/** Asks to allow a check's command (ApprovalDialog.tsx), and its answers. */
export const CHECK_ALLOW_LABEL = "Allow…";
export const CHECK_YES_LABEL = "Allow";
export const CHECK_DENY_LABEL = "Don't allow";
export const CHECK_RUN_LABEL = "Run check";
export const CHECK_SAVE_LABEL = "Save check";
export const CHECK_REMOVE_LABEL = "Remove check";
export const CHECK_PICK_FOLDER_LABEL = "Choose project folder…";
/** The dialog's button that marks a node done without a passing check. */
export const DONE_ANYWAY_LABEL = "Mark done anyway";

// -- Status list window (v0.9.3) ----------------------------------------------
// Rendered by ContextMenu.tsx (Change Status submenu) and StatusListDialog.tsx;
// selected on by tests/unit/ui/ContextMenu.test.tsx,
// tests/unit/ui/StatusListDialog.test.tsx and tests/ui/status-categories.spec.ts.

/** Last item of the Change Status submenu: opens the status list window. */
export const EDIT_STATUSES_LABEL = "Edit statuses…";
/** Title of the window that edits the open roadmap's statuses. */
export const STATUS_LIST_TITLE = "Statuses of this roadmap";
/** `aria-label` of the window's text area holding the status list as JSON. */
export const STATUS_LIST_TEXT_LABEL = "Status list (JSON)";
/** The window's button that checks the text and saves the list. */
export const STATUS_LIST_SAVE_LABEL = "Save";

// -- Side panel metadata editor ---------------------------------------------
// Rendered by MetadataEditor.tsx; read by
// tests/unit/ui/SidePanel.metadataEditor.test.tsx.

/** Placeholders of a metadata row's key and value inputs. */
export const METADATA_KEY_PLACEHOLDER = "key";
export const METADATA_VALUE_PLACEHOLDER = "value";
/** Visible text of the button that adds an empty metadata row. */
export const METADATA_ADD_ROW_LABEL = "+ Add row";
