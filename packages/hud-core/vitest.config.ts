import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		name: "hud-core",
		environment: "node",
		include: ["tests/**/*.test.ts"],
	},
});
