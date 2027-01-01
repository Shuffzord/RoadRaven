import { electroview } from "../rpc";

/** Packs a link's text in the main process, which has brotli built in. */
export async function packInMain(text: string): Promise<string> {
	const answer = await electroview?.rpc?.request.packText({ text });
	if (!answer) throw new Error("no main process to pack with");
	return answer.packed;
}
