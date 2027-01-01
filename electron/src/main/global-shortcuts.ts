import { app, globalShortcut } from 'electron';

import type { GlobalShortcutStatus } from '../../../src/lib/electron-api';
import { toGlobalShortcutAccelerator } from '../../../src/lib/keyboard-shortcuts';
import { writeLog } from './logging';

type GlobalShortcutApi = Pick<typeof globalShortcut, 'register' | 'unregister'>;

export type GlobalShortcut = {
  /** The command it runs. */
  commandId: string;
  /** As Settings saves it; `none` turns it off. */
  shortcut: string;
  onPressed: () => void;
};

/** By the command, its shortcut and the accelerator the system holds for it, or null while it holds none. */
const current = new Map<string, { shortcut: string; accelerator: string | null }>();

function release(commandId: string, api: Pick<GlobalShortcutApi, 'unregister'>) {
  const accelerator = current.get(commandId)?.accelerator;
  if (accelerator) api.unregister(accelerator);
  current.delete(commandId);
}

function register({ commandId, shortcut, onPressed }: GlobalShortcut, api: GlobalShortcutApi) {
  if (shortcut === 'none') return null;
  const accelerator = toGlobalShortcutAccelerator(shortcut, process.platform);
  try {
    if (accelerator && api.register(accelerator, onPressed)) return accelerator;
    writeLog('main', 'failed to register a global shortcut', { commandId, accelerator: accelerator ?? shortcut }, 'warn');
  } catch (error) {
    writeLog('main', 'a global shortcut was rejected', { commandId, accelerator, error }, 'warn');
  }
  return null;
}

/**
 * Registers these shortcuts, and gives back those registered before that are not among them. One that
 * is registered already stays; one that failed is tried again, as another app may have let its keys go.
 */
export function setGlobalShortcuts(shortcuts: GlobalShortcut[], api: GlobalShortcutApi = globalShortcut) {
  const changed = shortcuts.filter(({ commandId, shortcut }) => {
    const before = current.get(commandId);
    return !before?.accelerator || before.shortcut !== shortcut;
  });
  const kept = new Set(shortcuts.filter((shortcut) => !changed.includes(shortcut)).map(({ commandId }) => commandId));
  // First of all, so that a shortcut can take the keys another one had.
  for (const commandId of [...current.keys()]) {
    if (!kept.has(commandId)) release(commandId, api);
  }
  for (const shortcut of changed) {
    current.set(shortcut.commandId, { shortcut: shortcut.shortcut, accelerator: register(shortcut, api) });
  }
}

type StatusDeps = {
  platform?: NodeJS.Platform;
  env?: { WAYLAND_DISPLAY?: string };
  ozonePlatform?: () => string;
};

/**
 * On Wayland, Electron asks the desktop's GlobalShortcuts portal for the keys. The desktop may
 * ask the user first or not hand them over at all, so a registration there is only a request.
 */
function usesWaylandPortal({
  platform = process.platform,
  env = process.env,
  ozonePlatform = () => app.commandLine.getSwitchValue('ozone-platform'),
}: StatusDeps) {
  return platform === 'linux' && Boolean(env.WAYLAND_DISPLAY) && ozonePlatform() !== 'x11';
}

export function getGlobalShortcutStatus(deps: StatusDeps = {}): GlobalShortcutStatus {
  return {
    shortcuts: Object.fromEntries([...current].map(([commandId, { shortcut, accelerator }]) => (
      [commandId, { shortcut, registered: accelerator !== null }]
    ))),
    wayland: usesWaylandPortal(deps),
  };
}
