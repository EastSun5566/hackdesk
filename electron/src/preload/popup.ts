import { contextBridge, ipcRenderer } from 'electron';

import type { HackDeskPopupAPI } from '../../../src/lib/electron-api';
import { ELECTRON_CHANNELS } from '../shared/channels';

const listenTo = <Value>(channel: string) => (listener: (value: Value) => void) => {
  const handler = (_event: Electron.IpcRendererEvent, value: Value) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
};

const api: HackDeskPopupAPI = {
  getState: () => ipcRenderer.invoke(ELECTRON_CHANNELS.popupGetState),
  onStateChange: listenTo(ELECTRON_CHANNELS.popupStateChanged),
  close: () => ipcRenderer.invoke(ELECTRON_CHANNELS.popupClose),
  createDraft: (text) => ipcRenderer.invoke(ELECTRON_CHANNELS.popupCreateDraft, text),
  readPluginData: (pluginIds) => ipcRenderer.invoke(ELECTRON_CHANNELS.popupReadPluginData, pluginIds),
  setPluginData: (update) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsSetData, update),
  onPluginDataChange: listenTo(ELECTRON_CHANNELS.pluginsDataChanged),
};

contextBridge.exposeInMainWorld('hackdeskPopupAPI', api);
