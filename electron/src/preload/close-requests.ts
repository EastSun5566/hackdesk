import { ipcRenderer } from 'electron';

import type { HackDeskCloseRequest } from '../../../src/lib/electron-api';
import { ELECTRON_CHANNELS } from '../shared/channels';

const listeners = new Set<(request: HackDeskCloseRequest) => void>();
let hasListened = false;

/** The workbench answers once it is there. Until then, the page has nothing unsaved, and the window can just close. */
ipcRenderer.on(ELECTRON_CHANNELS.appCloseRequested, (_event, request: HackDeskCloseRequest) => {
  if (!hasListened) void ipcRenderer.invoke(ELECTRON_CHANNELS.appConfirmClose);
  for (const listener of listeners) listener(request);
});

export function onCloseRequest(listener: (request: HackDeskCloseRequest) => void) {
  hasListened = true;
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
