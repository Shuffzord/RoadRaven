// The side panel's check fields: text a person types to a check and back.
import {
	type NewNodeCheck,
	NewNodeCheckSchema,
	type NodeCheck,
} from "../../../../../packages/core/src/check";

export type CheckForm = Record<
	"command" | "cwd" | "changed" | "unchanged" | "landedOn" | "pr",
	string
>;

/**
 * A command line as argv: words split at spaces, quotes kept together. Null
 * for shell syntax, which would not do what it says without a shell.
 */
export function parseCommand(line: string): string[] | null {
	const words: string[] = [];
	const token = /\s*((?:"[^"]*"|'[^']*'|[^\s"'&|;<>`$])+)(?=\s|$)/y;
	const text = line.trimEnd();
	while (token.lastIndex < text.length) {
		const word = token.exec(text)?.[1];
		if (word === undefined) return null;
		words.push(word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
	}
	return words;
}

function writeWord(word: string): string {
	if (/^[^\s"'&|;<>`$]+$/.test(word)) return word;
	// A double quote goes in single ones, next to the rest in double ones.
	return word
		.split('"')
		.map((part) => `"${part}"`)
		.join(`'"'`);
}

export function checkToForm(check: NodeCheck | undefined): CheckForm {
	return {
		command: check?.run?.map(writeWord).join(" ") ?? "",
		cwd: check?.cwd ?? "",
		changed: check?.files?.changed?.join(", ") ?? "",
		unchanged: check?.files?.unchanged?.join(", ") ?? "",
		landedOn: check?.landedOn ?? "",
		pr: check?.pr ?? "",
	};
}

function patterns(text: string): string[] | undefined {
	const list = text.split(",").flatMap((p) => p.trim() || []);
	return list.length > 0 ? list : undefined;
}

/** The check a form describes, or what is wrong with it. */
export function formToCheck(form: CheckForm): NewNodeCheck | string {
	const run = parseCommand(form.command);
	if (!run)
		return "The command runs without a shell: no &&, |, >, $ or unclosed quotes. Put it in a script.";
	const changed = patterns(form.changed);
	const unchanged = patterns(form.unchanged);
	const parsed = NewNodeCheckSchema.safeParse({
		run: run.length > 0 ? run : undefined,
		cwd: form.cwd.trim() || undefined,
		files: changed || unchanged ? { changed, unchanged } : undefined,
		landedOn: form.landedOn.trim() || undefined,
		pr: form.pr || undefined,
	});
	if (parsed.success) return parsed.data;
	const [issue] = parsed.error.issues;
	return `${issue.path.map(String).join(".")} ${issue.message}`.trim();
}
