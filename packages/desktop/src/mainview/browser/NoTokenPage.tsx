/**
 * Shown instead of the app when the page was opened without the host's key
 * (browser mode): a bare http://127.0.0.1:<port>/ typed by hand, or a
 * browser profile that has never seen the link.
 */
export function NoTokenPage() {
	return (
		<main className="flex h-screen w-screen items-center justify-center bg-rv-bg-base p-6">
			<div className="max-w-[440px] rounded-xl border border-rv-border bg-rv-bg-elevated p-6">
				<h1 className="text-[15px] font-semibold text-rv-text-primary">
					Open RoadRaven from your agent's link
				</h1>
				<p className="mt-2 text-[13px] leading-normal text-rv-text-secondary">
					This page needs the key that is part of the link RoadRaven prints when
					it starts. Open that link, or start RoadRaven again to get a new one:
				</p>
				<pre className="mt-3 overflow-x-auto rounded-md border border-rv-border-subtle bg-rv-bg-input px-3 py-2 text-[12px] text-rv-text-primary">
					npx @roadraven/mcp
				</pre>
			</div>
		</main>
	);
}
