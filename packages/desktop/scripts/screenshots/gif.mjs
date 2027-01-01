// Turns moments (a page of HTML and how long it shows) into one GIF. Needs ffmpeg.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export async function writeGif(browser, moments, viewport, out) {
	const frames = mkdtempSync(join(tmpdir(), "gif-"));
	try {
		const page = await browser.newPage({ viewport });
		// Frames that look the same become one, shown for as long as all of them.
		const list = [];
		let last = "";
		for (const { html, ms } of moments) {
			if (html === last) {
				list.at(-1).ms += ms;
				continue;
			}
			last = html;
			await page.setContent(html);
			const file = join(frames, `${list.length}.png`);
			await page.screenshot({ path: file });
			list.push({ file, ms });
		}
		const concat = list
			.map((f) => `file '${f.file}'\nduration ${(f.ms / 1000).toFixed(3)}\n`)
			.join("");
		// ffmpeg ignores the last duration unless the frame is named once more.
		writeFileSync(
			join(frames, "list.txt"),
			`${concat}file '${list.at(-1).file}'\n`,
		);
		mkdirSync(dirname(out), { recursive: true });
		execFileSync("ffmpeg", [
			"-y",
			"-loglevel",
			"error",
			"-f",
			"concat",
			"-safe",
			"0",
			"-i",
			join(frames, "list.txt"),
			"-vf",
			"fps=10,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
			"-loop",
			"0",
			out,
		]);
		process.stdout.write(`${out}: ${list.length} different frames\n`);
	} finally {
		rmSync(frames, { recursive: true, force: true });
	}
}
