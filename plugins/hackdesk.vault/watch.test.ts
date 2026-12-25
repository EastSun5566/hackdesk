import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scanVault } from './files';
import type { VaultSnapshot } from './types';
import { watchVault } from './watch';

describe('watching a Local Vault', () => {
  const log = vi.fn();
  let vaultPath = '';
  beforeEach(async () => { vaultPath = await mkdtemp(join(tmpdir(), 'hackdesk-local-vault-')); });
  afterEach(async () => { await rm(vaultPath, { force: true, recursive: true }); });

  it('ignores scanner-excluded directories without scheduling a scan', async () => {
    vi.useFakeTimers();
    let notify!: (eventType: string, filename: string | Buffer | null) => void;
    const onChange = vi.fn();
    const watcher = watchVault(vaultPath, onChange, log, (_path, _options, listener) => {
      notify = listener;
      return { close: vi.fn(), on: vi.fn() } as never;
    });
    try {
      for (const filename of [
        '.git/index', 'Projects/.git/HEAD', 'Projects\\.git\\HEAD',
        'node_modules/package/index.js', 'Projects\\node_modules\\package\\index.js',
        '.hackdesk/manifest.json', Buffer.from('Projects/.hackdesk/manifest.json'),
      ]) {
        notify('change', filename);
        expect(vi.getTimerCount()).toBe(0);
      }
      watcher.pause();
      notify('change', '.git/index');
      watcher.resume();
      // Flush any unexpected resume-triggered scan before checking notifications.
      await scanVault(vaultPath);
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      watcher.close();
      vi.useRealTimers();
    }
  });

  it.each([
    'External.md', 'Projects\\External.md', Buffer.from('External.md'),
    '.github/Notes.md', 'node_modules.md', 'Projects/my-node_modules/Notes.md',
    null, '', Buffer.alloc(0),
  ])('keeps conservative debounced scans for event filename %s', async (filename) => {
    await writeFile(join(vaultPath, 'External.md'), '# External');
    vi.useFakeTimers();
    let notify!: (eventType: string, filename: string | Buffer | null) => void;
    let resolveChange!: (snapshot: VaultSnapshot) => void;
    const changed = new Promise<VaultSnapshot>((resolve) => {
      resolveChange = resolve;
    });
    const watcher = watchVault(vaultPath, resolveChange, log, (_path, _options, listener) => {
      notify = listener;
      return { close: vi.fn(), on: vi.fn() } as never;
    });
    try {
      notify('change', filename);
      await vi.advanceTimersByTimeAsync(149);
      expect(vi.getTimerCount()).toBe(1);
      notify('rename', filename);
      await vi.advanceTimersByTimeAsync(149);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(changed).resolves.toMatchObject({
        notes: [expect.objectContaining({ title: 'External' })],
      });
    } finally {
      watcher.close();
      vi.useRealTimers();
    }
  });

  it('refreshes once after filesystem events arrive while the watcher is paused', async () => {
    let notify: ((eventType: string, filename: string | Buffer | null) => void) | undefined;
    let resolveChange!: (snapshot: VaultSnapshot) => void;
    const changed = new Promise<VaultSnapshot>((resolve) => {
      resolveChange = resolve;
    });
    const close = vi.fn();
    const watcher = watchVault(
      vaultPath,
      resolveChange,
      log,
      (_path, _options, listener) => {
        notify = listener;
        return { close, on: vi.fn() } as never;
      },
    );

    watcher.pause();
    await writeFile(join(vaultPath, 'External.md'), '# External');
    notify?.('change', 'External.md');
    watcher.resume();

    await expect(changed).resolves.toMatchObject({
      notes: [expect.objectContaining({ title: 'External' })],
    });
    watcher.close();
  });
});
