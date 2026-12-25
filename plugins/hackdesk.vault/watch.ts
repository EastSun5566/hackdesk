import { watch, type FSWatcher } from 'node:fs';

import { IGNORED_DIRS, scanVault } from './files';
import type { VaultSnapshot } from './types';

type WatchFileSystem = (
  path: string,
  options: { recursive: boolean },
  listener: (eventType: string, filename: string | Buffer | null) => void,
) => FSWatcher;

export type VaultWatcher = {
  close: () => void;
  pause: () => void;
  resume: (refresh?: boolean) => void;
};

/** Scans a folder again when something in it changes. */
export function watchVault(
  vaultRoot: string,
  onChange: (snapshot: VaultSnapshot) => void,
  log: (message: string, error: unknown) => void,
  watchFileSystem: WatchFileSystem = watch,
): VaultWatcher {
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let scanning = false;
  let scanAgain = false;
  let closed = false;
  let pauseDepth = 0;
  let dirtyWhilePaused = false;

  const runScan = async () => {
    if (closed) {
      return;
    }
    if (scanning) {
      scanAgain = true;
      return;
    }
    scanning = true;
    try {
      const snapshot = await scanVault(vaultRoot);
      if (!closed) {
        onChange(snapshot);
      }
    } catch (error) {
      log('Failed to rescan local vault after filesystem event.', error);
    } finally {
      scanning = false;
      if (!closed && scanAgain) {
        scanAgain = false;
        void runScan();
      }
    }
  };

  const notify = (_eventType?: string, filename?: string | Buffer | null) => {
    if (closed) {
      return;
    }
    if (filename && filename.toString().split(/[\\/]/).some((segment) => IGNORED_DIRS.has(segment))) {
      return;
    }
    if (pauseDepth > 0) {
      dirtyWhilePaused = true;
      return;
    }
    if (timer) {
      clearTimeout(timer);
    }

    timer = setTimeout(() => {
      timer = null;
      void runScan();
    }, 150);
  };

  try {
    watcher = watchFileSystem(vaultRoot, { recursive: true }, notify);
    watcher.on('error', (error) => log('Local vault watcher failed.', error));
  } catch (error) {
    log('Failed to watch local vault.', error);
  }

  return {
    close: () => {
      closed = true;
      scanAgain = false;
      if (timer) {
        clearTimeout(timer);
      }
      watcher?.close();
    },
    pause: () => {
      pauseDepth += 1;
      if (timer) {
        clearTimeout(timer);
        timer = null;
        dirtyWhilePaused = true;
      }
    },
    resume: (refresh = false) => {
      if (closed) {
        return;
      }

      pauseDepth = Math.max(0, pauseDepth - 1);
      if (pauseDepth === 0 && (refresh || dirtyWhilePaused)) {
        dirtyWhilePaused = false;
        void runScan();
      }
    },
  };
}
