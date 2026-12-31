/**
 * Linear text helpers. Plan files are somebody else's input: nothing here may
 * cost more than one walk over it, however many markers are left open.
 */

/** `text` without each `open … close` span; an unclosed one stays. */
export function stripSpans(text: string, open: string, close: string): string {
	let out = "";
	let from = 0;
	for (;;) {
		const start = text.indexOf(open, from);
		const end = start < 0 ? -1 : text.indexOf(close, start + open.length);
		if (end < 0) return out + text.slice(from);
		out += text.slice(from, start);
		from = end + close.length;
	}
}

/** What the first `open … close` span holds. */
export function inner(
	text: string,
	open: string,
	close: string,
): string | undefined {
	const start = text.indexOf(open);
	const end = start < 0 ? -1 : text.indexOf(close, start + open.length);
	return end < 0 ? undefined : text.slice(start + open.length, end);
}

const LINE_LIMIT = 1000;
const TOO_LONG = new RegExp(`^[^\\n]{${LINE_LIMIT + 1}}`, "m");

export const hasLongLine = (text: string): boolean => TOO_LONG.test(text);
const LONG_LINE = new RegExp(`^([^\\n]{${LINE_LIMIT}})[^\\n]+`, "gm");

/** Lines and runs of spaces cut short, so no line pattern can stall on one. */
export const boundLines = (text: string): string =>
	text.replace(/[ \t]{41,}/g, " ".repeat(40)).replace(LONG_LINE, "$1");
