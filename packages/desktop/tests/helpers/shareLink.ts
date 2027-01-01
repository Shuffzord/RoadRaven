// Share links as the app makes them, packed by the app's own handler.
import { createShareRpcHandlers } from "../../src/bun/rpc/shareRpc";
import { makeShareLink, packText } from "../../src/mainview/share/shareLink";

export const pack = async (text: string): Promise<string> =>
	(await createShareRpcHandlers().packText({ text })).packed;

type Args = Parameters<typeof makeShareLink>;
type Rest = Args extends [unknown, ...infer R] ? R : never;
export const makeLink = (...rest: Rest) => makeShareLink(pack, ...rest);

/** The `#…` part of a link around any text, as a stranger could make one. */
export const forge = (layout: unknown): Promise<string> =>
	packText(pack, typeof layout === "string" ? layout : JSON.stringify(layout));
