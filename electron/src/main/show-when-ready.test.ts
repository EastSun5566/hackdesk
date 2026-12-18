import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import { onceReadyToShow } from './show-when-ready';

function createWindow() {
  const window = Object.assign(new EventEmitter(), {
    destroyed: false,
    isDestroyed: () => window.destroyed,
    webContents: new EventEmitter(),
  });
  return window;
}

describe('onceReadyToShow', () => {
  it('shows a Linux window when the page has loaded, without waiting for a paint that may never come', () => {
    const window = createWindow();
    const show = vi.fn();
    onceReadyToShow(window as never, show, 'linux');

    window.webContents.emit('did-finish-load');
    window.emit('ready-to-show');
    window.webContents.emit('did-finish-load');

    expect(show).toHaveBeenCalledTimes(1);
  });

  it('shows a Linux window on the first paint when it comes before the load finishes', () => {
    const window = createWindow();
    const show = vi.fn();
    onceReadyToShow(window as never, show, 'linux');

    window.emit('ready-to-show');
    window.webContents.emit('did-finish-load');

    expect(show).toHaveBeenCalledTimes(1);
  });

  it.each(['darwin', 'win32'] as const)('waits for the first paint on %s', (platform) => {
    const window = createWindow();
    const show = vi.fn();
    onceReadyToShow(window as never, show, platform);

    window.webContents.emit('did-finish-load');
    expect(show).not.toHaveBeenCalled();
    window.emit('ready-to-show');
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('does not show a window destroyed before it was ready', () => {
    const window = createWindow();
    const show = vi.fn();
    onceReadyToShow(window as never, show, 'linux');

    window.destroyed = true;
    window.webContents.emit('did-finish-load');
    window.emit('ready-to-show');

    expect(show).not.toHaveBeenCalled();
  });
});
