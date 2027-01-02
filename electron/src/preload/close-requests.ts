import { ipcRenderer } from 'electron';

import type { HackDeskCloseRequest } from '../../../src/lib/electron-api';
import { ELECTRON_CHANNELS } from '../shared/channels';

const listeners = new Set<(request: HackDeskCloseRequest) => void>();
let hasListened = false;
/** The answer to a request from before the workbench was there. */
let early: Promise<void> | null = null;

/** Lets the window close, unless there is unsaved text that can't be written to disk. */
async function closeWhenKept() {
  const isKept: unknown = await ipcRenderer.invoke(ELECTRON_CHANNELS.unsavedNotesFlush).catch(() => false);
  if (isKept === true) await ipcRenderer.invoke(ELECTRON_CHANNELS.appConfirmClose);
}

/** The workbench answers once it is there. Until then, the window can just close when all unsaved text is on disk. */
ipcRenderer.on(ELECTRON_CHANNELS.appCloseRequested, (_event, request: HackDeskCloseRequest) => {
  if (!hasListened) early = closeWhenKept();
  for (const listener of listeners) listener(request);
});

export function onCloseRequest(listener: (request: HackDeskCloseRequest) => void) {
  listeners.add(listener);
  if (!hasListened) {
    hasListened = true;
    // A window that is still open has to ask. The main process sends the request again, rather than this page
    // keeping it: that way it comes after the news of which text is not on disk.
    void early?.then(() => ipcRenderer.invoke(ELECTRON_CHANNELS.appRepeatCloseRequest));
  }
  return () => { listeners.delete(listener); };
}
