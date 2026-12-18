import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const OUT_DIR = resolve(__dirname, "../../../../artifacts/demo");
const VIDEO = resolve(OUT_DIR, "roadraven-demo.webm");
const GIF = resolve(OUT_DIR, "roadraven-demo.gif");

// 1.25x speed, 720 px wide, 6 fps, 40 colours: about 9.5 MB for the 57 s run.
// Width is what keeps the card text readable, so the frame rate pays for it.
const GIF_FILTER =
	"setpts=PTS/1.25,fps=6,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=40:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle";

/**
 * Plays src/mainview/demo/index.html from load to its last line and keeps the
 * recording. The show itself is DEMO_STEPS in src/mainview/demo/script.ts;
 * nothing here knows what happens in it.
 */
test("records the scripted run", async ({ page }) => {
	await page.goto("/demo/");
	// The run is over when the button offers a replay.
	await expect(page.getByRole("button", { name: "Replay" })).toBeVisible({
		timeout: 120_000,
	});
	// Hold on the last line.
	await page.waitForTimeout(2500);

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
