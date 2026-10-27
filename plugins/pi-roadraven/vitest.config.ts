import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		name: "pi-roadraven",
		environment: "node",
		include: ["tests/**/*.test.ts"],
	},
});
