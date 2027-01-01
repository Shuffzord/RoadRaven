// The viewer for shared roadmaps: a static page that shows the roadmap its
// own address holds (`#v1.…`) or names (`?url=…`), or a file the visitor
// opens, read-only.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { resolveTheme } from "../../../../../shared/themeSchema";
import { ThemeProvider } from "../components/ThemeProvider";
import { useUiStore } from "../store/uiStore";
import { applyTheme } from "../theme/applyTheme";
import { DEFAULT_THEME_ID, themeForId } from "../themes";
import { NeverBlank } from "./ViewApp";
import { ViewPage } from "./ViewPage";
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
createRoot(rootEl).render(
	<StrictMode>
		<ThemeProvider>
			<NeverBlank>
				<ViewPage />
			</NeverBlank>
		</ThemeProvider>
	</StrictMode>,
);
