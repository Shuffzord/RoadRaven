// The key a document goes by between the host and its tabs (browser mode):
// `DocSnapshot.docKey`, and the `docKey` a tab names in `browser.docSync`.
// The host makes it and a tab takes it apart, so both do it here.
//
//   "none"            no document
//   "untitled:<id>"   an unsaved document, named after its first root
//   <absolute path>   a file

import type { RoadmapSchema } from "../packages/core/src/schema.ts";
import type { DocSnapshot } from "./browserProtocol.ts";

export const NO_DOCUMENT = "none";
const UNTITLED = "untitled:";

/** The key of an unsaved document. It follows the first root, so an edit
 *  that changes the first root changes the key. */
export function untitledKey(schema: RoadmapSchema): string {
	return `${UNTITLED}${schema.nodes[0]?.id ?? ""}`;
}

export function isUntitledKey(docKey: string): boolean {
	return docKey.startsWith(UNTITLED);
}

/** The key of the document a store holds. */
export function docKeyOf(
	doc: Pick<DocSnapshot, "schema" | "filePath" | "isUntitled">,
): string {
	if (!doc.schema) return NO_DOCUMENT;
	if (doc.filePath && !doc.isUntitled) return doc.filePath;
	return untitledKey(doc.schema);
}

/** The file a key names; null for an unsaved document or none. */
export function fileOfKey(docKey: string): string | null {
	return docKey === NO_DOCUMENT || isUntitledKey(docKey) ? null : docKey;
}
