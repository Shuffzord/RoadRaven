import { useEffect, useRef } from "react";
import type { RoadmapNode } from "../../../../../packages/core/src/schema";
import {
	MENU_TRIGGER_SELECTOR,
	STRUCTURE_KEYS,
	statusForHotkey,
} from "../lib/domContract";
import { type FileCommandId, getFileCommand } from "../lib/fileCommands";
import { requestNodeFocus } from "../lib/focusRequest";
import { stepHistoryAndReveal } from "../lib/historyActions";
import { getNodeCollapseState, toggleNodeCollapse } from "../lib/nodeCollapse";
import { changeStatus } from "../lib/proofGate";
import { indentAndReveal, outdentAndReveal } from "../lib/structureActions";
import { useEventLogStore } from "../store/eventLogStore";
import { usePreferencesStore } from "../store/preferencesStore";
import { findParentAndIndex, useRoadmapStore } from "../store/roadmapStore";
import { useUiStore } from "../store/uiStore";
import type { useInlineRename } from "./useInlineRename";

interface RouterDeps {
	inlineRename: ReturnType<typeof useInlineRename>;
	togglePanelFocus: () => void;
}

/**
 * Marks the app as being driven by the keyboard right now.
 *
 * Added on keydown and removed on mousedown, both in capture phase and both
 * BEFORE the browser runs that event's own focus default action — so anything
 * reacting to a `focus` event can ask which device caused it. Drives the
 * dashed focus ring (index.css) and whether a card that receives native focus
 * also asks the camera to reveal it (RoadmapNode.tsx).
 */
export const KEYBOARD_NAV_CLASS = "keyboard-nav-active";

/** True when the last input the app saw was a key, not a pointer. */
export function isKeyboardNav(): boolean {
	return document.body.classList.contains(KEYBOARD_NAV_CLASS);
}

function isInTextInput(active: Element | null): boolean {
	if (!active) return false;
	const el = active as HTMLElement;
	return !!(
		el.tagName === "INPUT" ||
		el.tagName === "TEXTAREA" ||
		el.isContentEditable ||
		el.closest?.(".cm-editor")
	);
}

/**
 * True when the user has text selected anywhere in the document. Ctrl/Cmd+C
 * then belongs to the browser (copy what they selected), not the node copy.
 */
function hasTextSelection(): boolean {
	const selection = window.getSelection();
	return !!selection && !selection.isCollapsed && selection.toString() !== "";
}

/**
 * True while a sidebar Outline row holds DOM focus. The node shortcuts below
 * the text-input guard (arrows, Enter, Space, Delete, …) are canvas-owned;
 * from the outline the row's own button semantics apply instead.
 */
function isInOutline(active: Element | null): boolean {
	return !!active?.closest?.("[data-outline-tree]");
}

/**
 * True while a menu button (MenuSelect, the File menu, …) holds DOM focus.
 * Enter / Space / ArrowDown then open that menu and Tab moves focus on
 * natively; the canvas shortcuts below must not run on the focused node.
 * Escape still falls through: a closed menu does not use it, and the event
 * log drawer closes on Escape from its filter triggers.
 */
function isMenuTrigger(active: Element | null): boolean {
	return !!active?.matches?.(MENU_TRIGGER_SELECTOR);
}

function isModalOpen(): boolean {
	// Radix renders dialogs with role="dialog" + data-state="open" to a Portal
	// outside the canvas. When a modal is open, the canvas router must stand
	// down so Enter/Space/Escape reach the dialog's own handlers (delete
	// confirmation, etc.) instead of firing mutation shortcuts.
	// Verified against @radix-ui/react-dialog ^1.1 — if Radix changes these
	// attributes in a future major, this guard silently stops working.
	return !!document.querySelector('[role="dialog"][data-state="open"]');
}

function isMenuOpen(): boolean {
	// Radix ContextMenu mounts Content (role="menu") via portal only while open.
	// Pitfall 7: if the router processed Enter while the menu was open, both the
	// menu's onSelect AND the router's addChild would fire on the focused node.
	// Verified against @radix-ui/react-context-menu ^2.2 — update this selector
	// if upgrading past a Radix major that changes role or data-state usage.
	return !!document.querySelector('[role="menu"]');
}

// Arrow navigation keeps the comfort zone (`nearest`): recentring on every
// key press whips the camera (UAT decision, commit aad416e).
function navigateSibling(nodeId: string, delta: number): void {
	const schema = useRoadmapStore.getState().schema;
	if (!schema) return;
	const found = findParentAndIndex(schema.nodes, nodeId);
	if (!found) return;
	const next = found.parentArray[found.index + delta];
	if (next) requestNodeFocus(next.id, { align: "nearest" });
}

function enterChild(nodeId: string): void {
	// A6: on a COLLAPSED node the child-direction key expands it and keeps
	// focus (WAI-ARIA tree); the next press enters the first child. Entering
	// straight away would put `focusedNodeId` on a card that is not mounted,
	// and Phase 0 showed the user is then stranded — the canvas shows no
	// focus at all and the next sibling key resolves inside the hidden
	// subtree too (RC6). Collapse state lives in fileViewStore (v0.8.4 Phase
	// 4), read here via lib/nodeCollapse.ts.
	const { hasChildren, collapsed } = getNodeCollapseState(nodeId);
	if (hasChildren && collapsed) {
		toggleNodeCollapse(nodeId);
		return;
	}
	const schema = useRoadmapStore.getState().schema;
	if (!schema) return;
	const found = findParentAndIndex(schema.nodes, nodeId);
	if (!found) return;
	const target: RoadmapNode = found.parentArray[found.index];
	const first = target.children?.[0];
	if (first) requestNodeFocus(first.id, { align: "nearest" });
}

// A6: the parent-direction key means "go to the parent" in a spatial canvas.
// It never collapses — `C` is the only key that does.
function returnToParent(nodeId: string): void {
	const schema = useRoadmapStore.getState().schema;
	if (!schema) return;
	const found = findParentAndIndex(schema.nodes, nodeId);
	if (!found?.parent) return;
	requestNodeFocus(found.parent.id, { align: "nearest" });
}

/**
 * v0.8.2 F3 — file shortcuts, routed through the fileCommands registry so the
 * keyboard, the File menu and the Welcome screen share one definition of
 * each verb. Returns true when the key was claimed.
 *
 *   Ctrl+N new · Ctrl+O open · Ctrl+S save · Ctrl+Shift+S save as · Ctrl+B sidebar
 *   Ctrl+, preferences (v0.8.2 Phase 4)
 *
 * Save / Save As work from inside a text input too (saving from the notes
 * editor is expected); the others respect the input-focused guard.
 */
const FILE_SHORTCUTS: ReadonlyArray<{
	key: string;
	shift: boolean;
	/** Also fires while a text input has the caret. */
	global: boolean;
	id: FileCommandId | UiShortcutId;
}> = [
	{ key: "s", shift: false, global: true, id: "save" },
	{ key: "s", shift: true, global: true, id: "saveAs" },
	{ key: "n", shift: false, global: false, id: "new" },
	{ key: "o", shift: false, global: false, id: "open" },
	{ key: "b", shift: false, global: false, id: "toggleSidebar" },
	{ key: ",", shift: false, global: true, id: "preferences" },
];

/** Shortcuts that open UI rather than run a file verb. */
const UI_SHORTCUTS = {
	toggleSidebar: () => useUiStore.getState().toggleSidebar(),
	preferences: () => usePreferencesStore.getState().openPreferences(),
} as const;
type UiShortcutId = keyof typeof UI_SHORTCUTS;

function isUiShortcut(id: FileCommandId | UiShortcutId): id is UiShortcutId {
	return id in UI_SHORTCUTS;
}

function handleFileShortcut(e: KeyboardEvent, inTextInput: boolean): boolean {
	if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
	const key = e.key.toLowerCase();
	const hit = FILE_SHORTCUTS.find(
		(s) => s.key === key && s.shift === e.shiftKey,
	);
	if (!hit || (inTextInput && !hit.global)) return false;
	e.preventDefault();
	if (isUiShortcut(hit.id)) {
		UI_SHORTCUTS[hit.id]();
		return true;
	}
	const command = getFileCommand(hit.id);
	if (command.isEnabled(useRoadmapStore.getState())) void command.run();
	return true;
}

/**
 * Create-and-rename: reveal the new node in the middle of the canvas and open
 * its rename input there (RC4).
 *
 * `center` because a freshly created node is a jump-to, not a neighbour, and
 * because only a jump-to may expand collapsed ancestors on the way. The store
 * returns null when it refused the create (no schema, unknown parent).
 */
function renameNewNode(newId: string | null | undefined): void {
	if (!newId) return;
	requestNodeFocus(newId, { align: "center", rename: true });
}

/**
 * Ctrl/Cmd+Z undoes; Ctrl/Cmd+Y and Ctrl/Cmd+Shift+Z redo (Windows and macOS
 * habits). Null for anything else.
 */
function historyKeyStep(e: KeyboardEvent): "undo" | "redo" | null {
	if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
	const key = e.key.toLowerCase();
	if (key === "z") return e.shiftKey ? "redo" : "undo";
	if (key === "y" && !e.shiftKey) return "redo";
	return null;
}

/** The keys that only look: the ones a read-only page keeps. */
function isViewKey(e: KeyboardEvent): boolean {
	if (e.ctrlKey || e.metaKey || e.altKey) return false;
	const active = document.activeElement;
	if (e.key === " " && active?.closest("button, a")) return false;
	// The arrows scroll the side panel and the "About this view" panel.
	if (active?.closest("aside, section")) return /^(F6|Escape)$/.test(e.key);
	return /^(Arrow\w+| |c|F6|Escape)$/i.test(e.key);
}

export function useKeyboardRouter(deps: RouterDeps): void {
	// Mirror the latest deps in a ref so the document listener never needs to
	// be detached/re-attached when volatile state (inlineRename.state, etc.)
	// changes. The ref is updated on every render; the handler always reads fresh
	// values through it, so stale-closure bugs are not possible.
	const depsRef = useRef(deps);
	depsRef.current = deps;

	// Main shortcut handler
	useEffect(() => {
		const handler = (e: KeyboardEvent): void => {
			const deps = depsRef.current;
			// Modal dialogs own their own keyboard handling. If one is open,
			// the router must not intercept — otherwise Enter confirms delete
			// but also addChild fires underneath, Space selects behind the
			// overlay, etc.
			if (isModalOpen()) return;
			if (isMenuOpen()) return;
			const active = document.activeElement;
			const inTextInput = isInTextInput(active);
			const store = useRoadmapStore.getState();
			const focusedId = store.focusedNodeId;

			// Ctrl+Shift+L (or Cmd+Shift+L on mac) — toggle event log drawer (D-18)
			if (
				(e.ctrlKey || e.metaKey) &&
				e.shiftKey &&
				e.key.toLowerCase() === "l"
			) {
				if (inTextInput) return; // respect Phase 3 input-focused guard
				e.preventDefault();
				useEventLogStore.getState().toggleOpen();
				return;
			}

			// Ctrl+F / Cmd+F — focus the header node-search input. Global (works
			// even from a text input / CodeMirror) so it overrides the browser's
			// native find, matching the Ctrl+F affordance shown in the search box.
			if (
				(e.ctrlKey || e.metaKey) &&
				!e.shiftKey &&
				e.key.toLowerCase() === "f"
			) {
				e.preventDefault();
				window.dispatchEvent(new CustomEvent("roadraven:focus-search"));
				return;
			}

			// Ctrl+N / Ctrl+O / Ctrl+S / Ctrl+Shift+S / Ctrl+B — file verbs (v0.8.2 F3)
			if (handleFileShortcut(e, inTextInput)) return;

			// F3 / Shift+F3 — step to next / previous search match. Global, like a
			// browser find-next, so it works while the canvas (not the input) holds
			// focus. When no search is active, fall through (don't swallow F3) so
			// the key isn't consumed app-wide for no reason.
			if (e.key === "F3" && store.searchMatchIds.length > 0) {
				e.preventDefault();
				store.stepSearchMatch(e.shiftKey ? -1 : 1);
				return;
			}

			// F6 — the WAI-ARIA pane-switch key: move real DOM focus between the
			// canvas and the SidePanel. Global, ABOVE the text-input guard
			// below, because switching panes is exactly what a user editing a
			// panel field needs and a function key can never be part of what
			// they are typing. Escape and every printable key still return
			// first when a field has the caret.
			if (e.key === "F6") {
				e.preventDefault();
				deps.togglePanelFocus();
				return;
			}

			// Context-aware Ctrl+C / Ctrl+V — defers to native when typing in a text input
			if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "v")) {
				if (inTextInput) return;
				if (e.key === "c") {
					if (!focusedId || hasTextSelection()) return;
					e.preventDefault();
					void store.copySubtreeToClipboard(focusedId);
					return;
				}
				if (e.key === "v") {
					e.preventDefault();
					void store.pasteFromClipboard(focusedId);
					return;
				}
			}

			// Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z — undo/redo (v0.8.4 Phase 6). Native
			// inside a text input or the notes editor, like Ctrl+C/Ctrl+V.
			const historyStep = historyKeyStep(e);
			if (historyStep) {
				if (inTextInput) return;
				e.preventDefault();
				stepHistoryAndReveal(historyStep);
				return;
			}

			if (inTextInput || isInOutline(active)) return;
			if (e.key !== "Escape" && isMenuTrigger(active)) return;

			// C — toggle collapse/expand on the focused node's subtree. Drives the
			// same chevron-click path the mouse uses (fileViewStore owns the
			// collapse state, v0.8.4 Phase 4; see lib/nodeCollapse.ts). Modifier-free
			// to match the other node shortcuts (F2/Tab/Enter/Space/Del); the
			// Ctrl/Cmd+C copy shortcut above already returned before reaching here.
			if (
				(e.key === "c" || e.key === "C") &&
				!e.ctrlKey &&
				!e.metaKey &&
				!e.altKey &&
				focusedId
			) {
				if (toggleNodeCollapse(focusedId)) e.preventDefault();
				return;
			}

			// 1..9 — set status by number (v0.8.4 Phase 5): the nth status of
			// the open roadmap (domContract.ts statusForHotkey). Modifier-free,
			// like C.
			const hotkeyStatus =
				!e.ctrlKey && !e.metaKey && !e.altKey && focusedId
					? statusForHotkey(store.schema ?? {}, e.key)
					: undefined;
			if (focusedId && hotkeyStatus) {
				e.preventDefault();
				void changeStatus(focusedId, hotkeyStatus);
				return;
			}

			// Ctrl+D — duplicate focused; auto-rename the copy so the user can
			// retitle it without a second keystroke.
			if ((e.ctrlKey || e.metaKey) && e.key === "d") {
				if (focusedId) {
					e.preventDefault();
					renameNewNode(store.duplicateNode(focusedId));
				}
				return;
			}

			// Ctrl+Up / Ctrl+Down — reorder siblings in BOTH layouts. D-8: this
			// legacy pair is deliberately separate from STRUCTURE_KEYS below
			// (in LR it equals that table's move pair; in TB it is an extra).
			if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp") {
				if (focusedId) {
					e.preventDefault();
					store.moveNodeUp(focusedId);
				}
				return;
			}
			if ((e.ctrlKey || e.metaKey) && e.key === "ArrowDown") {
				if (focusedId) {
					e.preventDefault();
					store.moveNodeDown(focusedId);
				}
				return;
			}

			// F2 — inline rename on focused node. `nearest`, not `center`:
			// renaming a node the user is looking at must not whip the camera,
			// but an off-screen one is revealed before its input opens.
			if (e.key === "F2" && focusedId) {
				e.preventDefault();
				requestNodeFocus(focusedId, { align: "nearest", rename: true });
				return;
			}

			// Enter / Shift+Enter / Tab — creation shortcuts. Each states one
			// create-and-rename intent, so the new node becomes the focus, the
			// camera reaches it and only then does its input open (RC4).
			if (e.key === "Enter" && !e.shiftKey && focusedId) {
				e.preventDefault();
				renameNewNode(store.addChild(focusedId));
				return;
			}
			if (e.key === "Enter" && e.shiftKey && focusedId) {
				e.preventDefault();
				renameNewNode(store.addSiblingAbove(focusedId));
				return;
			}
			// BUG-2: must guard against Shift+Tab. Without !e.shiftKey,
			// Shift+Tab also matches and creates a sibling below — combined
			// with BUG-1 (chevron in tab cycle) the user perceives this as
			// "Shift+Tab collapses my nodes" because addSiblingBelow bumps
			// dataKey, which makes react-d3-tree re-init and reset collapse
			// state via initialDepth (a separate bug, BUG-3, deferred).
			if (e.key === "Tab" && !e.shiftKey && focusedId) {
				e.preventDefault();
				renameNewNode(store.addSiblingBelow(focusedId));
				return;
			}

			// Delete / Backspace — confirmed delete via requestDelete (leaf: immediate; non-leaf: dialog)
			if ((e.key === "Delete" || e.key === "Backspace") && focusedId) {
				e.preventDefault();
				store.requestDelete(focusedId);
				return;
			}

			// Space — promote focused to selected.
			// stopPropagation so a DOM-focused node button (from an earlier
			// click) doesn't also receive the keypress and fire its onClick,
			// which would snap selection back to the click-focused node rather
			// than the arrow-navigated focusedId.
			if (e.key === " " && focusedId) {
				e.preventDefault();
				e.stopPropagation();
				requestNodeFocus(focusedId, { align: "nearest", select: true });
				return;
			}

			// Arrow navigation, reorder and indent/outdent — axis depends on
			// layout orientation. TB: children flow downward, siblings are
			// horizontal neighbors. LR: children flow rightward, siblings are
			// vertical neighbors. Four pairs switch on the layout: plain
			// navigation, Ctrl/Cmd reorder (sibling axis), Alt indent/outdent
			// (hierarchy axis). Holding a modifier with an arrow never
			// navigates (v0.8.4 Phase 5, RC2).
			if (focusedId && e.key.startsWith("Arrow")) {
				const isLR = store.layoutOrientation === "LR";
				const siblingKeys = isLR
					? { prev: "ArrowUp", next: "ArrowDown" }
					: { prev: "ArrowLeft", next: "ArrowRight" };
				const hierarchyKeys = isLR
					? { child: "ArrowRight", parent: "ArrowLeft" }
					: { child: "ArrowDown", parent: "ArrowUp" };
				// Move and indent/outdent keys come from STRUCTURE_KEYS
				// (domContract.ts), the same table the context menu's hints
				// read. D-8: the legacy Ctrl+Up/Down pair above always
				// reorders in both layouts; the table's move pair adds the
				// sibling axis for the OTHER layout (TB gains Ctrl+Left/Right
				// — in LR these keys equal the legacy pair, already handled
				// and returned above).
				const keys = STRUCTURE_KEYS[store.layoutOrientation];

				if ((e.ctrlKey || e.metaKey) && !e.altKey) {
					if (e.key === keys.moveUp.key) {
						e.preventDefault();
						store.moveNodeUp(focusedId);
					} else if (e.key === keys.moveDown.key) {
						e.preventDefault();
						store.moveNodeDown(focusedId);
					}
					return;
				}
				if (e.altKey && !e.ctrlKey && !e.metaKey) {
					if (e.key === keys.indent.key) {
						e.preventDefault();
						indentAndReveal(focusedId);
					} else if (e.key === keys.outdent.key) {
						e.preventDefault();
						outdentAndReveal(focusedId);
					}
					return;
				}
				if (!e.ctrlKey && !e.metaKey && !e.altKey) {
					if (e.key === siblingKeys.prev) {
						e.preventDefault();
						navigateSibling(focusedId, -1);
						return;
					}
					if (e.key === siblingKeys.next) {
						e.preventDefault();
						navigateSibling(focusedId, 1);
						return;
					}
					if (e.key === hierarchyKeys.child) {
						e.preventDefault();
						enterChild(focusedId);
						return;
					}
					if (e.key === hierarchyKeys.parent) {
						e.preventDefault();
						returnToParent(focusedId);
						return;
					}
				}
			}

			// Escape — closes drawer when focus is inside it; otherwise falls through
			// to rename-cancel / deselect-node (Phase 3 contract, UAT 04-06 drive-by fix).
			// Selector matches the EventLogDrawer's <section aria-label="Event log">
			// directly — biome flags an explicit role="region" on <section> as
			// redundant (implicit ARIA semantic role), so we anchor on the
			// element + accessible-name attribute instead. The drawer's region
			// role is preserved by the section element semantic.
			if (e.key === "Escape") {
				const drawer = document.querySelector(
					'section[aria-label="Event log"]',
				);
				const isOpen = useEventLogStore.getState().isOpen;
				if (
					isOpen &&
					drawer &&
					active instanceof Node &&
					drawer.contains(active)
				) {
					e.preventDefault();
					useEventLogStore.getState().setOpen(false);
					return;
				}
				if (deps.inlineRename.state.nodeId) {
					e.preventDefault();
					deps.inlineRename.cancel();
					return;
				}
				store.setSelectedNode(null);
			}
		};

		// Capture phase so the router wins before RoadmapNodeCard's own
		// onKeyDown (which would re-fire onSelect on the DOM-focused card and
		// override arrow-navigation targeting). The wrapper forwards to the
		// handler and then stops propagation for any key the handler claimed
		// (claimed === preventDefault was called), so the card's bubble-phase
		// onKeyDown never sees Space/Enter/etc.
		const capturingHandler = (e: KeyboardEvent): void => {
			if (useUiStore.getState().readOnly && !isViewKey(e)) return;
			handler(e);
			if (e.defaultPrevented) e.stopPropagation();
		};
		document.addEventListener("keydown", capturingHandler, true);
		return () =>
			document.removeEventListener("keydown", capturingHandler, true);
	}, []);

	// Keyboard/mouse mode toggle for focus-ring visibility.
	// onKey MUST use capture phase: the main router above also uses capture +
	// stopPropagation on claimed keys. If this listener ran in bubble phase,
	// the router's stopPropagation would prevent it from ever adding the
	// keyboard-nav-active class, and the dashed focus ring would never appear
	// during arrow navigation.
	useEffect(() => {
		const onKey = (): void => {
			document.body.classList.add(KEYBOARD_NAV_CLASS);
		};
		const onMouse = (): void => {
			document.body.classList.remove(KEYBOARD_NAV_CLASS);
		};
		document.addEventListener("keydown", onKey, true);
		document.addEventListener("mousedown", onMouse);
		return () => {
			document.removeEventListener("keydown", onKey, true);
			document.removeEventListener("mousedown", onMouse);
		};
	}, []);
}
