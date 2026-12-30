/**
 * A roadmap that another program keeps writing: the view of a repo's plan files
 * that `roadraven-mcp plans` maintains. The app reloads it sooner and never
 * writes it back unedited.
 */
export const isPlanView = (path: string): boolean =>
	/[\\/]\.roadraven[\\/][^\\/]+\.roadmap\.json$/.test(path);
