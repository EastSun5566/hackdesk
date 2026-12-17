import type { BrowserWindow } from 'electron';

type ReadyWindow = Pick<BrowserWindow, 'once' | 'isDestroyed'> & {
  webContents: Pick<BrowserWindow['webContents'], 'once'>;
};

/**
 * Runs `show` once a window created with `show: false` has content to show.
 *
 * `ready-to-show` waits for the first paint. On Wayland a hidden window has no surface, so it never
 * paints and the event may never come (electron/electron#48859): the window would stay hidden. On
 * Linux the page finishing its load counts too, whichever comes first. Elsewhere only the paint does.
 */
export function onceReadyToShow(window: ReadyWindow, show: () => void, platform: NodeJS.Platform = process.platform) {
  let shown = false;
  const run = () => {
    if (shown || window.isDestroyed()) return;
    shown = true;
    show();
  };
  window.once('ready-to-show', run);
  if (platform === 'linux') {
    window.webContents.once('did-finish-load', run);
  }
}
