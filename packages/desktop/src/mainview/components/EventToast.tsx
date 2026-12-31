import type { RoadmapSchema } from "../../../../../packages/core/src/schema";
import { unknownStatusHint } from "../../../../../packages/core/src/statusCategory";
import {
	commandLine,
	PLUGIN_UPDATE_STEPS,
} from "../../../../../shared/claudePlugin";
import type { MismatchRemedy } from "../../../../../shared/types";
import { useRoadmapStore } from "../store/roadmapStore";
import type { ActiveToast, ToastType } from "../store/toastStore";
import { CopyCommand, openPluginDialog } from "./PluginUpdateDialog";

interface Props {
	toast: ActiveToast;
	onDismiss: () => void;
}

interface Remedy {
	body: string;
	/** Shown in a monospace line with a Copy button. */
	command?: string;
	/** Offer "Update now", which opens the plugin update dialog. */
	updateNow?: boolean;
}

export const UPDATE_NOW_LABEL = "Update now";

const INSTALLER_BASE_URL =
	"https://raw.githubusercontent.com/Shuffzord/RoadRaven/master";

/** One-line RoadRaven installer for this platform. */
function appInstallCommand(): string | undefined {
	const ua = navigator.userAgent;
	if (ua.includes("Windows"))
		return `irm ${INSTALLER_BASE_URL}/install.ps1 | iex`;
	if (ua.includes("Linux") || ua.includes("Mac OS X"))
		return `curl -fsSL ${INSTALLER_BASE_URL}/install.sh | sh`;
	return undefined;
}

/** v0.8 version-mismatch remedies, keyed by the remedy the Bun process picked. */
const MISMATCH_REMEDY: Record<
	MismatchRemedy,
	(producerVersion: string, appVersion: string) => Remedy
> = {
	"update-app": (producerVersion) => ({
		body: `Update RoadRaven to ${producerVersion}.`,
		command: appInstallCommand(),
	}),
	"restart-agent": () => ({
		body: "RoadRaven updated its MCP server — restart your agent session to load it.",
	}),
	"update-plugin": () => ({
		body: "Update the RoadRaven plugin, then restart Claude Code:",
		command: commandLine(PLUGIN_UPDATE_STEPS),
		updateNow: true,
	}),
	"update-npm": (_producerVersion, appVersion) => ({
		body: `Re-register the MCP server at ${appVersion}, then restart your agent:`,
		// One command per line: cmd.exe does not split on `;`.
		command: `claude mcp remove roadraven\nclaude mcp add -s user roadraven -- npx -y @roadraven/mcp@${appVersion}`,
	}),
	reinstall: () => ({
		body: "Re-run the Setup Wizard and install the integration.",
	}),
};

/**
 * Remedy carried in a version_mismatch detail (`<producer>|<app>|<remedy>`),
 * or null for a detail without one (pre-remedy shape).
 */
function renderMismatchRemedy(detail?: string): Remedy | null {
	const [producerVersion = "?", appVersion = "?", remedy = ""] = (
		detail ?? ""
	).split("|");
	if (!Object.hasOwn(MISMATCH_REMEDY, remedy)) return null;
	return MISMATCH_REMEDY[remedy as MismatchRemedy](producerVersion, appVersion);
}

/**
 * An invalid_status detail is `<status>|<accepted ids>` (eventServer.ts); one
 * without the ids is the status alone.
 */
function invalidStatusParts(detail?: string): { status: string; ids?: string } {
	const cut = detail?.lastIndexOf("|") ?? -1;
	if (!detail || cut < 0) return { status: detail ?? "?" };
	return { status: detail.slice(0, cut), ids: detail.slice(cut + 1) };
}

/** D-23 exact single-event headline strings, keyed by toast type. */
const SINGLE_HEADLINE: Record<
	ToastType,
	(source: string, detail?: string) => string
> = {
	malformed: (source) => `Invalid event from ${source}.`,
	unknown_node: (source) => `Event for unknown node from ${source}.`,
	invalid_status: (source, detail) =>
		`Unknown status '${invalidStatusParts(detail).status}' from ${source}.`,
	disconnect: (source) => `Producer ${source} disconnected.`,
	version_mismatch: (_source, detail) => {
		const [producerVersion, appVersion] = (detail ?? "").split("|");
		return `MCP server version ${producerVersion ?? "?"} does not match RoadRaven ${appVersion ?? "?"}.`;
	},
	file_info: (_source, detail) => detail ?? "",
	file_error: (_source, detail) => detail ?? "",
};

/**
 * Build single-event headline string per D-23 exact copy strings.
 */
function renderSingleHeadline(
	type: ToastType,
	source: string,
	detail?: string,
): string {
	return SINGLE_HEADLINE[type](source, detail);
}

/** D-23 exact single-event body strings, keyed by toast type. null for disconnect (no body). */
const SINGLE_BODY: Record<ToastType, string | null> = {
	malformed: "See event log for details.",
	unknown_node: "Node id not found in the current roadmap.",
	invalid_status: "See event log for details.",
	disconnect: null,
	version_mismatch: "Update the RoadRaven plugin or the app.",
	file_info: null,
	file_error: null,
};

/**
 * Build single-event body string per D-23. Returns null for disconnect (no body).
 * An unknown status offers the category names the open roadmap takes.
 */
function renderSingleBody(
	type: ToastType,
	detail: string | undefined,
	schema: RoadmapSchema | null,
): string | null {
	const { ids } = invalidStatusParts(detail);
	if (type === "invalid_status" && ids)
		return unknownStatusHint(ids, schema ?? {});
	return SINGLE_BODY[type];
}

/**
 * D-24 exact merged-count headline strings, keyed by toast type. Disconnect
 * merges are rare but covered to satisfy TypeScript's exhaustive Record; no
 * console.* per user CLAUDE.md (I-19).
 */
const MERGED_HEADLINE: Record<
	ToastType,
	(source: string, count: number) => string
> = {
	malformed: (source, count) => `${count} invalid events from ${source}.`,
	unknown_node: (source, count) =>
		`${count} events for unknown nodes from ${source}.`,
	invalid_status: (source, count) =>
		`${count} events with unknown status from ${source}.`,
	// D-23 says disconnects fire once per disconnect; this branch is
	// defensive — no console.* per user CLAUDE.md / I-19.
	disconnect: (source, count) =>
		`Producer disconnect events (×${count}) from ${source}.`,
	version_mismatch: (source, count) =>
		`${count} version mismatches from ${source}.`,
	// File toasts merge only on an identical repeat; the message stands alone.
	file_info: (_source, count) => `${count}× the same file notice.`,
	file_error: (_source, count) => `${count}× the same file error.`,
};

/**
 * Build merged-count headline per D-24.
 */
function renderMergedHeadline(
	type: ToastType,
	source: string,
	count: number,
): string {
	return MERGED_HEADLINE[type](source, count);
}

/**
 * Build merged-count body per D-24.
 */
function renderMergedBody(type: ToastType): string | null {
	if (type === "disconnect" || type === "file_info" || type === "file_error")
		return null;
	if (type === "version_mismatch")
		return "Update the RoadRaven plugin or the app.";
	return "See event log for details.";
}

/**
 * EventToast — renders a single error/info toast with exact D-23 copy strings.
 * Body renderers are split per I-05 (renderSingleBody / renderMergedBody).
 * Disconnect toasts use an info stripe (grey); all others use an error stripe (red).
 * No Retry button per D-22.
 */
export function EventToast({ toast, onDismiss }: Props) {
	const schema = useRoadmapStore((s) => s.schema);
	const isMerged = toast.count > 1;
	const headline = isMerged
		? renderMergedHeadline(toast.type, toast.source, toast.count)
		: renderSingleHeadline(toast.type, toast.source, toast.detail);
	// v0.8: a version_mismatch toast (single or merged) shows the remedy the
	// app picked, from the latest detail.
	const remedy =
		toast.type === "version_mismatch"
			? renderMismatchRemedy(toast.detail)
			: null;
	const body =
		remedy?.body ??
		(isMerged
			? renderMergedBody(toast.type)
			: renderSingleBody(toast.type, toast.detail, schema));
	const isInfo = toast.type === "disconnect";
	const stripe = isInfo
		? "var(--rv-text-tertiary)"
		: "var(--rv-status-blocked)";

	return (
		<div
			role="alert"
			style={{
				position: "relative",
				background: "var(--rv-bg-surface)",
				border: "1px solid var(--rv-border)",
				borderLeft: `4px solid ${stripe}`,
				borderRadius: 8,
				padding: "12px 16px",
				boxShadow: "var(--rv-shadow-config)",
				zIndex: 9000,
				display: "flex",
				alignItems: "flex-start",
				gap: 12,
				minWidth: 280,
				maxWidth: 360,
			}}
		>
			<div style={{ flex: 1 }}>
				<div
					style={{
						fontSize: 12,
						fontWeight: 600,
						color: "var(--rv-text-primary)",
						marginBottom: body ? 4 : 0,
					}}
				>
					{headline}
				</div>
				{body && (
					<div style={{ fontSize: 11, color: "var(--rv-text-tertiary)" }}>
						{body}
					</div>
				)}
				{remedy?.updateNow && (
					<button
						type="button"
						onClick={() => openPluginDialog("update")}
						style={{
							marginTop: 8,
							background: "var(--rv-accent)",
							border: "none",
							borderRadius: 4,
							padding: "4px 10px",
							fontSize: 11,
							fontWeight: 600,
							color: "var(--rv-text-on-accent)",
							cursor: "pointer",
						}}
					>
						{UPDATE_NOW_LABEL}
					</button>
				)}
				{remedy?.command && <CopyCommand command={remedy.command} />}
			</div>
			<button
				type="button"
				onClick={onDismiss}
				style={{
					background: "none",
					border: "none",
					cursor: "pointer",
					color: "var(--rv-accent)",
					fontSize: 11,
					padding: "0 2px",
					flexShrink: 0,
					alignSelf: "flex-start",
				}}
			>
				Dismiss
			</button>
		</div>
	);
}
