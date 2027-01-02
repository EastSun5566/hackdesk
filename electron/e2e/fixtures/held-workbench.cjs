// Boots the real main process. While `holdWorkbench` is true, a window isn't told of the unsaved notes, so it
// stays as it is while it loads: the page is there, the workbench isn't yet. `--hold-workbench` starts that way.
const { app, ipcMain } = require('electron');

globalThis.holdWorkbench = app.commandLine.hasSwitch('hold-workbench');
globalThis.heldWorkbenches = 0;

const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handle(channel, channel !== 'unsaved-notes:send' ? listener : async (...args) => {
  if (globalThis.holdWorkbench) {
    globalThis.heldWorkbenches += 1;
    while (globalThis.holdWorkbench) await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return listener(...args);
});

require('../../dist/main.cjs');
