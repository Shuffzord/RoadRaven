/**
 * A roadmap that another program keeps writing: the view of a repo's plan files
 * that `roadraven-mcp plans` maintains. The app reloads it sooner and never
 * writes it back unedited.
 */

/** Where the view goes unless `--out` names another place. */
export const isPlanView = (path: string): boolean =>
	/[\\/]\.roadraven[\\/]plans\.roadmap\.json$/.test(path);

/** The mark the command puts on a view, wherever it wrote it. */
export function isGeneratedView(doc: unknown): boolean {
	const root = (
		doc as { nodes?: { metadata?: { planView?: unknown } }[] } | null
	)?.nodes?.[0];
	return root?.metadata?.planView === true;
}
