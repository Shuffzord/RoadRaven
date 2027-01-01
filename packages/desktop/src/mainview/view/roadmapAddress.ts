// The by-address form of a share link, `?url=<where the roadmap is>`: one
// public https file is read, without cookies, and nothing else.
import {
	parseJson,
	readCapped,
	readRoadmap,
	type SharedRoadmap,
	ShareProblem,
} from "../share/sharedRoadmap";

const TIMEOUT_MS = 20_000;

/** A file's page on GitHub: the file itself is on another host. */
const GITHUB_FILE = /^\/([^/]+\/[^/]+)\/(?:blob|raw)\/(.+)$/;

const needsHttps = () =>
	new ShareProblem(
		"This page reads a roadmap only from a full address that starts with https:// and holds no password.",
	);

/** The address to read, or a ShareProblem when it is not one to read. */
export function readableAddress(raw: string): string {
	const url = URL.canParse(raw) ? new URL(raw) : null;
	if (url?.protocol !== "https:" || url.username || url.password)
		throw needsHttps();
	const file = url.host === "github.com" && GITHUB_FILE.exec(url.pathname);
	return file
		? `https://raw.githubusercontent.com/${file[1]}/${file[2]}`
		: url.href;
}

/**
 * The roadmap at an address and the host that answered, which a redirect can
 * change; or a ShareProblem that says why not.
 */
export async function fetchRoadmap(
	raw: string,
): Promise<SharedRoadmap & { host: string }> {
	const address = readableAddress(raw);
	const { host } = new URL(address);
	const noAnswer = () =>
		new ShareProblem(
			`The browser could not read the file from ${host}. Either it is not reachable, or ${host} does not let other web pages read its files. A public file on GitHub works.`,
		);
	const response = await fetch(address, {
		credentials: "omit",
		referrerPolicy: "no-referrer",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	}).catch(() => {
		throw noAnswer();
	});
	if (!response.url.startsWith("https://")) throw needsHttps();
	if (!response.ok || !response.body)
		throw new ShareProblem(
			`${host} has no file to read at this address (it answered ${response.status}).`,
		);
	const text = await readCapped(response.body).catch((error: unknown) => {
		throw error instanceof ShareProblem ? error : noAnswer();
	});
	const shared = readRoadmap(
		parseJson(
			text.replace(/^\uFEFF/, ""),
			new ShareProblem("There is no valid roadmap here. The file is not JSON."),
		),
	);
	return { ...shared, host: new URL(response.url).host };
}
