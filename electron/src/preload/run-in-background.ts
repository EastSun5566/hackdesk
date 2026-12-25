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
    const answer: unknown = await ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsRunInBackground, commandId, args, { requestId });
    // It can overtake the last reports. One that fails may never have started, and then nothing tells of its end.
    await ended;
    return answer;
  } finally {
    ipcRenderer.removeListener(ELECTRON_CHANNELS.pluginsRunProgress, listener);
  }
}
