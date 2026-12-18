import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { resolveTheme } from "../../../../../shared/themeSchema";
import { ThemeProvider } from "../components/ThemeProvider";
import { useRoadmapStore } from "../store/roadmapStore";
import { applyTheme } from "../theme/applyTheme";
import { DEFAULT_THEME_ID, themeForId } from "../themes";
import { DemoApp } from "./DemoApp";
import { loadDemo } from "./useDemoRun";
import "./demo.css";

// Same first paint as main.tsx: the stylesheet carries no token values.
applyTheme(resolveTheme(themeForId(DEFAULT_THEME_ID)), DEFAULT_THEME_ID);

// Loaded before the first render so the canvas never shows the Welcome screen.
loadDemo();
// Left to right keeps the cards large enough to read on a small screen.
useRoadmapStore.getState().setLayout("LR");

const rootEl = document.getElementById("root");
if (!rootEl) {
	throw new Error("Root element #root not found in document");
}

createRoot(rootEl).render(
	<StrictMode>
		<ThemeProvider>
			<DemoApp />
		</ThemeProvider>
	</StrictMode>,
);
