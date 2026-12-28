// Another app to drop files on: a window that keeps the paths it was given in `window.received`.
const { app, BrowserWindow } = require('electron');

app.whenReady().then(() => {
  const window = new BrowserWindow({
    x: 1200, y: 100, width: 250, height: 400, frame: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false },
  });
  return window.loadURL(`data:text/html,${encodeURIComponent(`<body style="height: 100vh; margin: 0"><script>
    const { webUtils } = require('electron');
    window.received = [];
    document.addEventListener('dragover', (event) => event.preventDefault());
    document.addEventListener('drop', (event) => {
      event.preventDefault();
      window.received.push([...event.dataTransfer.files].map((file) => webUtils.getPathForFile(file)));
    });
  </script></body>`)}`);
});
