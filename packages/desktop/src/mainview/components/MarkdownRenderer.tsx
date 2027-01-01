import { useMemo } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import rehypeReact from "rehype-react";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { useUiStore } from "../store/uiStore";

type Root = Parameters<ReturnType<typeof rehypeSanitize>>[0];

type Element = Extract<Root["children"][number], { type: "element" }>;

/** Notes above this are longer than any the app's own samples hold by far. */
const MAX_NOTES = 10_000;
const MAX_DEPTH = 50;
const MAX_COLUMNS = 100;

/**
 * Whether a stranger's notes would freeze or crash the tab as Markdown: long
 * ones, and short ones that nest or widen without end.
 */
const isHeavy = (notes: string) =>
	notes.length > MAX_NOTES ||
	notes.split("\n").some((line) => line.split("|").length > MAX_COLUMNS);

/** Counted without recursion, before React and the browser recurse into it. */
function refuseDeep(tree: Root): void {
	const todo: [Root | Root["children"][number], number][] = [[tree, 0]];
	for (let next = todo.pop(); next; next = todo.pop()) {
		const [node, depth] = next;
		if (depth > MAX_DEPTH) throw new RangeError("These notes nest too deeply");
		if ("children" in node)
			for (const child of node.children) todo.push([child, depth + 1]);
	}
}

/** The link to a picture, or only its name where it is inside a link. */
function pictureLink(img: Element, inLink: boolean): void {
	const { src, alt } = img.properties;
	img.tagName = src && !inLink ? "a" : "span";
	img.properties = img.tagName === "a" ? { href: src } : {};
	img.children = [{ type: "text", value: `Picture: ${alt || src}` }];
}

/**
 * For a stranger's notes (src/mainview/view): a picture becomes a link, so
 * that reading a note fetches nothing, and links open in a new tab.
 */
function strangersLinks(node: Root | Element, inLink = false): void {
	for (const child of node.children) {
		if (child.type !== "element") continue;
		strangersLinks(child, inLink || child.tagName === "a");
		if (child.tagName === "img") pictureLink(child, inLink);
		// A footnote or a neighbouring file leads nowhere from the viewer page.
		if (child.tagName === "a")
			child.properties = /^(https?:|mailto:)/i.test(`${child.properties.href}`)
				? {
						href: child.properties.href,
						target: "_blank",
						rel: "noopener noreferrer",
					}
				: {};
	}
}

const processor = unified()
	.use(remarkParse)
	.use(remarkGfm)
	.use(remarkRehype)
	.use(rehypeSanitize, defaultSchema)
	.use(() => (tree: Root) => {
		if (!useUiStore.getState().readOnly) return;
		refuseDeep(tree);
		strangersLinks(tree);
	})
	.use(rehypeReact, {
		Fragment,
		jsx,
		jsxs,
		components: {
			h1: (props: React.ComponentProps<"h1">) => (
				<h1
					className="text-[14px] font-semibold leading-[1.3] text-rv-text-primary mb-4"
					{...props}
				/>
			),
			h2: (props: React.ComponentProps<"h2">) => (
				<h2
					className="text-[14px] font-semibold leading-[1.3] text-rv-text-primary mb-2"
					{...props}
				/>
			),
			h3: (props: React.ComponentProps<"h3">) => (
				<h3
					className="text-[13px] font-semibold leading-[1.3] text-rv-text-primary mb-2"
					{...props}
				/>
			),
			p: (props: React.ComponentProps<"p">) => (
				<p
					className="text-[13px] leading-[1.7] text-rv-text-secondary mb-2"
					{...props}
				/>
			),
			a: ({ href, children, ...rest }: React.ComponentProps<"a">) => (
				<a
					href={href}
					className="text-rv-accent no-underline hover:underline"
					{...rest}
				>
					{children}
				</a>
			),
			code: ({
				children,
				className,
				...rest
			}: React.ComponentProps<"code">) => {
				if (className) {
					return (
						<code
							className={`text-[11px] font-[Space_Grotesk] ${className}`}
							{...rest}
						>
							{children}
						</code>
					);
				}
				return (
					<code
						className="text-[11px] font-[Space_Grotesk] bg-rv-bg-elevated text-rv-accent rounded-[3px] px-1 py-0.5"
						{...rest}
					>
						{children}
					</code>
				);
			},
			pre: ({ children, ...rest }: React.ComponentProps<"pre">) => (
				<pre
					className="text-[11px] font-[Space_Grotesk] bg-rv-bg-elevated border border-rv-border rounded-[6px] p-2 mb-2 overflow-x-auto"
					{...rest}
				>
					{children}
				</pre>
			),
			ul: (props: React.ComponentProps<"ul">) => (
				<ul className="ml-4 mb-2 list-disc" {...props} />
			),
			ol: (props: React.ComponentProps<"ol">) => (
				<ol className="ml-4 mb-2 list-decimal" {...props} />
			),
			li: (props: React.ComponentProps<"li">) => (
				<li
					className="text-[13px] leading-[1.7] text-rv-text-secondary mb-1"
					{...props}
				/>
			),
			blockquote: (props: React.ComponentProps<"blockquote">) => (
				<blockquote
					className="border-l-[3px] border-rv-accent pl-4 text-rv-text-secondary italic mb-2"
					{...props}
				/>
			),
			table: (props: React.ComponentProps<"table">) => (
				<table className="w-full border-collapse mb-2" {...props} />
			),
			th: (props: React.ComponentProps<"th">) => (
				<th
					className="text-[11px] font-semibold uppercase bg-rv-bg-elevated p-2 text-left border-b border-rv-border-subtle"
					{...props}
				/>
			),
			td: (props: React.ComponentProps<"td">) => (
				<td
					className="text-[12px] p-2 border-b border-rv-border-subtle"
					{...props}
				/>
			),
			del: (props: React.ComponentProps<"del">) => (
				<del className="text-rv-text-tertiary" {...props} />
			),
			input: ({ type, checked, ...rest }: React.ComponentProps<"input">) => {
				if (type === "checkbox") {
					return (
						// biome-ignore lint/a11y/useSemanticElements: custom styled checkbox for markdown task lists
						<span
							className={`inline-block w-[14px] h-[14px] border border-rv-border rounded-[2px] mr-1.5 align-middle ${checked ? "bg-rv-accent" : ""}`}
							aria-checked={!!checked}
							role="checkbox"
							tabIndex={0}
						/>
					);
				}
				return <input type={type} {...rest} />;
			},
		},
	});

function render(content: string): React.ReactNode {
	return processor.processSync(content).result as React.ReactNode;
}

/** As text where Markdown would be too much; only a stranger's notes are. */
function renderStrangers(content: string): React.ReactNode {
	try {
		if (!isHeavy(content)) return render(content);
	} catch {
		// Too deep for the parser or for refuseDeep.
	}
	return (
		<pre className="text-[12px] text-rv-text-secondary whitespace-pre-wrap [overflow-wrap:anywhere]">
			{content}
		</pre>
	);
}

export function MarkdownRenderer({ content }: { content: string }) {
	const readOnly = useUiStore((s) => s.readOnly);
	const rendered = useMemo(
		() => (readOnly ? renderStrangers(content) : render(content)),
		[content, readOnly],
	);

	return <div className="markdown-notes">{rendered}</div>;
}
