import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const OUT_DIR = resolve(__dirname, "../../../../artifacts/demo");
const VIDEO = resolve(OUT_DIR, "roadraven-demo.webm");
const GIF = resolve(OUT_DIR, "roadraven-demo.gif");

// Playwright records 25 fps. The page plays slowed down and the GIF speeds the
// video up 2x, so every recorded frame is one GIF frame at 50 fps, the fastest
// rate browsers honour. The show ends up at 1.25x speed.
const VIDEO_SPEEDUP = 2;
const PAGE_RATE = 1.25 / VIDEO_SPEEDUP;

/** Runs the page's clocks and timers at `rate`; CSS animations go through CDP. */
function slowClocks(rate: number): void {
	const now = performance.now.bind(performance);
	const date = Date.now.bind(Date);
	const start = date();
	const raf = window.requestAnimationFrame.bind(window);
	const timeout = window.setTimeout.bind(window);
	const interval = window.setInterval.bind(window);
	performance.now = () => now() * rate;
	Date.now = () => start + (date() - start) * rate;
	// Not raf's own timestamp: the CDP playback rate shifts it off this clock.
	window.requestAnimationFrame = (cb) => raf(() => cb(performance.now()));
	window.setTimeout = ((fn: TimerHandler, ms = 0, ...args: unknown[]) =>
		timeout(fn, ms / rate, ...args)) as typeof window.setTimeout;
	window.setInterval = ((fn: TimerHandler, ms = 0, ...args: unknown[]) =>
		interval(fn, ms / rate, ...args)) as typeof window.setInterval;
}

// 720 px wide, 40 colours: about 42 MB. Width keeps the card text readable.
const GIF_FILTER = `setpts=PTS/${VIDEO_SPEEDUP},fps=50,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=40:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;

/**
 * Plays src/mainview/demo/index.html from load to its last line and keeps the
 * recording. The show itself is DEMO_STEPS in src/mainview/demo/script.ts;
 * nothing here knows what happens in it.
 */
test("records the scripted run", async ({ page }) => {
	await page.addInitScript(slowClocks, PAGE_RATE);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Animation.enable");
	await cdp.send("Animation.setPlaybackRate", { playbackRate: PAGE_RATE });
	await page.goto("/demo/");
	// The run is over when the button offers a replay.
	await expect(page.getByRole("button", { name: "Replay" })).toBeVisible({
		timeout: 120_000,
	});
	// Hold on the last line.
	await page.waitForTimeout(2500 / PAGE_RATE);

	mkdirSync(OUT_DIR, { recursive: true });
	const video = page.video();
	await page.close();
	await video?.saveAs(VIDEO);

	// -ss skips the blank frames before the first paint.
	const gif = spawnSync(
		"ffmpeg",
		[
			"-y",
			"-loglevel",
			"error",
			"-ss",
			"0.3",
			"-i",
			VIDEO,
			"-vf",
			GIF_FILTER,
			GIF,
		],
		{ stdio: "inherit" },
	);
	expect(
		gif.error,
		`The video is at ${VIDEO}. The GIF needs ffmpeg on the PATH.`,
	).toBeUndefined();
	expect(gif.status).toBe(0);
	process.stdout.write(`Demo video: ${VIDEO}\nDemo GIF:   ${GIF}\n`);
});
