import { app, screen, type BrowserWindow, type Rectangle } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeLog } from './logging';
import { fitToWorkArea, mainWindowMinimumSize } from './window-geometry';

type PersistedWindowState = {
  bounds?: Rectangle;
  isMaximized?: boolean;
};

type DisplayBounds = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>;

const WINDOW_STATE_FILE = 'window-state.json';
const MIN_VISIBLE_EDGE = 80;

function getWindowStatePath() {
  return join(app.getPath('userData'), WINDOW_STATE_FILE);
}

function intersects(a: DisplayBounds, b: DisplayBounds) {
  return (
    a.x < b.x + b.width - MIN_VISIBLE_EDGE
    && a.x + a.width > b.x + MIN_VISIBLE_EDGE
    && a.y < b.y + b.height - MIN_VISIBLE_EDGE
    && a.y + a.height > b.y + MIN_VISIBLE_EDGE
  );
}

function overlapArea(a: DisplayBounds, b: DisplayBounds) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

export function normalizeWindowState(
  state: PersistedWindowState | null,
  fallbackBounds: Rectangle,
  displayBounds: DisplayBounds[],
): PersistedWindowState {
  const bounds = state?.bounds;
  // The display holding most of the window, as screen.getDisplayMatching picks it.
  const display = bounds && displayBounds
    .filter((candidate) => intersects(bounds, candidate))
    .reduce<DisplayBounds | undefined>((best, candidate) => (
      !best || overlapArea(bounds, candidate) > overlapArea(bounds, best) ? candidate : best
    ), undefined);
  const minimum = display && mainWindowMinimumSize(display);
  const restored = bounds && display && minimum && bounds.width >= minimum.width && bounds.height >= minimum.height
    // Saved on a larger screen, or before the display scale went up: shrink it onto this one.
    ? fitToWorkArea(bounds, display)
    : null;

  return {
    bounds: restored ?? fallbackBounds,
    isMaximized: Boolean(state?.isMaximized),
  };
}

export function readWindowState(fallbackBounds: Rectangle): PersistedWindowState {
  let state: PersistedWindowState | null = null;
  const statePath = getWindowStatePath();

  if (existsSync(statePath)) {
    try {
      state = JSON.parse(readFileSync(statePath, 'utf8')) as PersistedWindowState;
    } catch {
      state = null;
    }
  }

  return normalizeWindowState(
    state,
    fallbackBounds,
    screen.getAllDisplays().map((display) => display.workArea),
  );
}

function writeWindowState(window: BrowserWindow) {
  if (window.isDestroyed()) return;
  try {
    const statePath = getWindowStatePath();
    const state: PersistedWindowState = {
      bounds: window.getBounds(),
      isMaximized: window.isMaximized(),
    };

    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(state, null, 2));
  } catch (error) {
    writeLog('main', 'failed to persist window state', error, 'warn');
  }
}

export function persistWindowState(window: BrowserWindow) {
  let timeout: NodeJS.Timeout | null = null;

  const scheduleWrite = () => {
    if (window.isDestroyed()) {
      return;
    }

    if (timeout) {
      clearTimeout(timeout);
    }

    timeout = setTimeout(() => {
      timeout = null;
      writeWindowState(window);
    }, 250);
  };

  window.on('resize', scheduleWrite);
  window.on('move', scheduleWrite);
  window.on('maximize', scheduleWrite);
  window.on('unmaximize', scheduleWrite);
  const clearPendingWrite = () => {
    if (timeout) {
      clearTimeout(timeout);
      timeout = null;
    }
  };
  window.on('close', () => {
    clearPendingWrite();
    writeWindowState(window);
  });
  window.once('closed', clearPendingWrite);
}
