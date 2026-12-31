/**
 * The first task appeared after RoadRaven started: show its view in the host,
 * unless the person already has a roadmap open.
 */
import { readSentinel } from "../sentinel";
import { PACKAGE_VERSION } from "../version";

type Ask = (
	method: string,
	params: Record<string, unknown>,
) => Promise<{ result?: { filePath?: string | null } }>;

function asker(socket: WebSocket): Ask {
	let sent = 0;
	return (method, params) =>
		new Promise((resolve, reject) => {
			const id = `plans-${++sent}`;
			const timer = setTimeout(() => reject(new Error("no answer")), 5000);
			timer.unref?.();
			socket.addEventListener("message", (event) => {
				const frame = JSON.parse(String(event.data));
				if (frame.id !== id) return;
				clearTimeout(timer);
				resolve(frame);
			});
			socket.send(JSON.stringify({ type: "request", id, method, params }));
		});
}

export async function openInHost(out: string): Promise<void> {
	const sentinel = await readSentinel({ maxAttempts: 1 });
	if (!sentinel.ok) return;
	const socket = new WebSocket(sentinel.url);
	try {
		await new Promise((resolve, reject) => {
			socket.addEventListener("open", resolve);
			socket.addEventListener("error", reject);
		});
		socket.send(
			JSON.stringify({
				type: "hello",
				source: "claude-code",
				version: PACKAGE_VERSION,
			}),
		);
		const ask = asker(socket);
		const open = await ask("getOpenFile", {});
		if (!open.result?.filePath) await ask("openFile", { path: out });
	} finally {
		socket.close();
	}
}
