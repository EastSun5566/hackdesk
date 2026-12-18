import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async importOriginal => {
  const fs = {
    ...await importOriginal<typeof import('node:fs')>(),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
  };
  return { ...fs, default: fs };
});
vi.mock('./logging', () => ({ writeLog: vi.fn() }));

vi.mock('electron', () => ({
  app: {
    getPath: () => '/tmp/hackdesk-test',
  },
  screen: {
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
  },
}));

import { normalizeWindowState, persistWindowState } from './window-state';
import { writeLog } from './logging';

const fallbackBounds = { x: 10, y: 10, width: 1180, height: 760 };
const displays = [{ x: 0, y: 0, width: 1440, height: 900 }];

describe('window state normalization', () => {
  it('keeps visible persisted bounds', () => {
    expect(normalizeWindowState({
      bounds: { x: 200, y: 120, width: 1000, height: 700 },
      isMaximized: true,
    }, fallbackBounds, displays)).toEqual({
      bounds: { x: 200, y: 120, width: 1000, height: 700 },
      isMaximized: true,
    });
  });

  it('falls back when the persisted window is off-screen or too small', () => {
    expect(normalizeWindowState({
      bounds: { x: 5000, y: 5000, width: 1000, height: 700 },
      isMaximized: false,
    }, fallbackBounds, displays).bounds).toEqual(fallbackBounds);

    expect(normalizeWindowState({
      bounds: { x: 20, y: 20, width: 200, height: 120 },
      isMaximized: false,
    }, fallbackBounds, displays).bounds).toEqual(fallbackBounds);
  });
});

describe('window state on a scaled-up screen', () => {
  // A 1920×1080 screen at 200% display scaling, as windows measure it.
  const scaled = [{ x: 0, y: 0, width: 960, height: 540 }];

  it('restores a window smaller than the layout minimum when that fills the screen', () => {
    const bounds = { x: 0, y: 0, width: 960, height: 540 };
    expect(normalizeWindowState({ bounds, isMaximized: false }, fallbackBounds, scaled).bounds).toEqual(bounds);
  });

  it('shrinks a window saved at a larger size onto the screen', () => {
    expect(normalizeWindowState({
      bounds: { x: 200, y: 120, width: 1180, height: 760 },
      isMaximized: false,
    }, fallbackBounds, scaled).bounds).toEqual({ x: 0, y: 0, width: 960, height: 540 });
  });
});

describe('window state across displays', () => {
  // A laptop screen at 200% with a larger monitor to its right.
  const laptopAndMonitor = [{ x: 0, y: 0, width: 960, height: 540 }, { x: 960, y: 0, width: 1920, height: 1080 }];

  it('keeps a window that spans both displays where it is when most of it is on the larger one', () => {
    const bounds = { x: 600, y: 50, width: 1180, height: 760 };
    expect(normalizeWindowState({ bounds, isMaximized: false }, fallbackBounds, laptopAndMonitor).bounds).toEqual(bounds);
  });

  it('fits a window that is mostly on the smaller display onto it', () => {
    expect(normalizeWindowState({
      bounds: { x: 0, y: 0, width: 1180, height: 760 },
      isMaximized: false,
    }, fallbackBounds, laptopAndMonitor).bounds).toEqual({ x: 0, y: 0, width: 960, height: 540 });
  });
});

describe('window state persistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(writeFileSync).mockReset();
    vi.mocked(writeLog).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  function createWindow() {
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: vi.fn(() => false),
      getBounds: vi.fn(() => fallbackBounds),
      isMaximized: vi.fn(() => false),
    });
    persistWindowState(window as unknown as BrowserWindow);
    return window;
  }

  it('debounces geometry changes and flushes on normal close', () => {
    const window = createWindow();
    window.emit('resize');
    window.emit('move');
    vi.advanceTimersByTime(250);
    expect(writeFileSync).toHaveBeenCalledOnce();
    expect(JSON.parse(String(vi.mocked(writeFileSync).mock.calls[0][1]))).toEqual({ bounds: fallbackBounds, isMaximized: false });
    window.emit('resize');
    window.emit('close');
    vi.advanceTimersByTime(250);
    expect(writeFileSync).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('never reads bounds after destroy, even if closed cleanup runs: %s', emitsClosed => {
    const window = createWindow();
    window.emit('resize');
    window.isDestroyed.mockReturnValue(true);
    if (emitsClosed) window.emit('closed');
    vi.advanceTimersByTime(250);
    expect(window.getBounds).not.toHaveBeenCalled();
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('logs a failed write without throwing from the timer or close handler', () => {
    const window = createWindow();
    const error = new Error('Storage unavailable');
    vi.mocked(writeFileSync).mockImplementation(() => { throw error; });
    window.emit('move');
    expect(() => vi.advanceTimersByTime(250)).not.toThrow();
    expect(() => window.emit('close')).not.toThrow();
    expect(writeLog).toHaveBeenCalledWith('main', 'failed to persist window state', error, 'warn');
  });
});
