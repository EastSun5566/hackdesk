import { ipcRenderer, type IpcRendererEvent } from 'electron';

import { ELECTRON_CHANNELS } from '../shared/channels';

type Follow = { requestId: string; onProgress?: (value: unknown) => void };

/** Runs a command in the `main.ts` of its plugin, and passes on what it reports before it is done. */
export async function runInBackground(commandId: string, args: unknown, follow?: Follow): Promise<unknown> {
  if (!follow) return ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsRunInBackground, commandId, args);
  const { requestId, onProgress } = follow;
  let end!: () => void;
  const ended = new Promise<void>((resolve) => { end = resolve; });
  const listener = (_event: IpcRendererEvent, id: string, report: { value: unknown } | null) => {
    if (id !== requestId) return;
    if (report) onProgress?.(report.value);
    else end();
  };
  ipcRenderer.on(ELECTRON_CHANNELS.pluginsRunProgress, listener);
  try {
    return await ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsRunInBackground, commandId, args, { requestId });
  } finally {
    // The answer can overtake the last reports.
    await ended;
    ipcRenderer.removeListener(ELECTRON_CHANNELS.pluginsRunProgress, listener);
  }
}
