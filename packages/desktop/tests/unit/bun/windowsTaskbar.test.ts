import { win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { windowsTaskbarProperties } from "../../../src/bun/platform/windowsTaskbar";

describe("Windows taskbar relaunch", () => {
	const executable =
		"C:\\Apps with spaces\\RoadRaven\\stable\\app\\bin\\cottontail.exe";
	const metadata = {
		identifier: "io.github.shuffzord.roadraven",
		displayName: "RoadRaven",
		channel: "stable",
	};

	it("pins the launcher, with all relaunch properties set before the explicit ID", () => {
		expect(windowsTaskbarProperties(executable, metadata)).toEqual([
			[2, '"C:\\Apps with spaces\\RoadRaven\\stable\\app\\bin\\launcher.exe"'],
			[3, "C:\\Apps with spaces\\RoadRaven\\stable\\app\\Resources\\app.ico,0"],
			[4, "RoadRaven"],
			[5, "io.github.shuffzord.roadraven.stable"],
		]);
	});

	it("keeps identity and relaunch paths stable across updates", () => {
		const next = { ...metadata, version: "999.0.0", hash: "new-hash" };
		expect(windowsTaskbarProperties(executable, next)).toEqual(
			windowsTaskbarProperties(executable, metadata),
		);
	});

	it("separates canary from stable and resolves Unicode paths without the working directory", () => {
		const canaryExe = "D:\\Zażółć\\RoadRaven\\canary\\app\\bin\\cottontail.exe";
		const properties = windowsTaskbarProperties(canaryExe, {
			...metadata,
			channel: "canary",
		});
		expect(properties[0]).toEqual([
			2,
			`"${win32.join(win32.dirname(canaryExe), "launcher.exe")}"`,
		]);
		expect(properties.slice(2)).toEqual([
			[4, "RoadRaven (canary)"],
			[5, "io.github.shuffzord.roadraven.canary"],
		]);
	});
});
