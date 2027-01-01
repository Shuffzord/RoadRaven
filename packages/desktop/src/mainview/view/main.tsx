// The viewer for shared roadmaps: a static page that shows the roadmap its
// own address holds (`#v1.…`) or names (`?url=…`), read-only.
import { type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { resolveTheme } from "../../../../../shared/themeSchema";
import { ThemeProvider } from "../components/ThemeProvider";
import { ShareProblem } from "../share/sharedRoadmap";
import { useUiStore } from "../store/uiStore";
import { applyTheme } from "../theme/applyTheme";
import { DEFAULT_THEME_ID, themeForId } from "../themes";
import { openShared, showShared } from "./openShared";
import { MessagePage, NeverBlank, ViewApp } from "./ViewApp";
import "./view.css";

// Same first paint as main.tsx: the stylesheet carries no token values.
applyTheme(resolveTheme(themeForId(DEFAULT_THEME_ID)), DEFAULT_THEME_ID);
useUiStore.setState({ readOnly: true });
// Another link pasted into the same tab changes only the part after the `#`.
window.addEventListener("hashchange", () => window.location.reload());

const rootEl = document.getElementById("root");
if (!rootEl) {
	throw new Error("Root element #root not found in document");
}
const root = createRoot(rootEl);
const render = (page: ReactNode) =>
	root.render(
		<StrictMode>
			<ThemeProvider>
				<NeverBlank>{page}</NeverBlank>
			</ThemeProvider>
		</StrictMode>,
	);

render(<MessagePage title="Opening the roadmap…" />);
try {
	const opened = await openShared(window.location);
	if (opened) {
		showShared(opened);
		document.title = `${opened.roadmap.title} · RoadRaven`;
		render(<ViewApp opened={opened} />);
	} else {
		render(
			<MessagePage
				title="No roadmap in this link"
				text="This page shows a roadmap that somebody shared from RoadRaven. The link you opened holds none: ask for it again, or copy all of it."
			/>,
		);
	}
} catch (error) {
	const known = error instanceof ShareProblem;
	render(
		<MessagePage
			title="This roadmap cannot be opened"
			text={
				known
					? error.message
					: "This browser could not read the link. A current version of Chrome, Edge, Firefox or Safari can."
			}
		/>,
	);
}
