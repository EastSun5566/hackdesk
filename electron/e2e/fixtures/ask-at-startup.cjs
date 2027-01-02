// Runs HackDesk. With --ask-at-startup, asks it for Quick Hack as `hackdesk --quick-capture` does, right after its first window is created.
const { app } = require('electron');
const { join } = require('node:path');

const repoRoot = join(__dirname, '../../..');
globalThis.windowCount = 0;
app.on('browser-window-created', () => {
  globalThis.windowCount += 1;
  if (globalThis.windowCount > 1 || !app.commandLine.hasSwitch('ask-at-startup')) return;
  setImmediate(() => app.emit('second-instance', {}, ['--quick-capture'], repoRoot));
});

app.setAppPath(repoRoot);
require('../../dist/main.cjs');
