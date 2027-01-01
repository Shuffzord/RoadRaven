import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import type { RoadmapRPCType } from "../../../../../shared/types.ts";

type PackText = RoadmapRPCType["bun"]["requests"]["packText"];

const OPTIONS = {
	params: {
		[constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
		[constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
		// 512 KB, more than a link's text. Part of the link format: the reader
		// refuses any other (src/mainview/share/openLink.ts).
		[constants.BROTLI_PARAM_LGWIN]: 19,
	},
};

/** Packs the text of a share link (src/mainview/share/shareLink.ts). */
export const createShareRpcHandlers = () => ({
	packText: async ({
		text,
	}: PackText["params"]): Promise<PackText["response"]> => {
		const packed = await promisify(brotliCompress)(Buffer.from(text), OPTIONS);
		return { packed: packed.toString("base64") };
	},
});
