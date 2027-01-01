import { create } from "zustand";

/** Whether the "Copy share link" dialog (ShareLinkDialog) is open. */
export const useShareStore = create<{ open: boolean }>(() => ({ open: false }));
