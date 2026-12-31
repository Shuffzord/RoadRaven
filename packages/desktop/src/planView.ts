/**
 * A roadmap that another program keeps writing: the view of a repo's plan files
 * that `roadraven-mcp plans` maintains. The app reloads it sooner and never
 * writes it back unedited.
 */
export const isPlanView = (path: string): boolean =>
	/[\\/]\.roadraven[\\/][^\\/]+\.roadmap\.json$/.test(path);

/** Why an agent's edit to such a view is refused, naming the file to edit. */
export const planViewReason = (source = "the plan file it came from") =>
	`This roadmap is a view of other tools' plan files and follows them, so this edit would not stay. Edit ${source} instead.`;
