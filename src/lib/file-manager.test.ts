import { afterEach, describe, expect, it, vi } from 'vitest';

import { fileManagerName } from './file-manager';

describe('fileManagerName', () => {
  it.each([['darwin', 'Finder'], ['win32', 'File Explorer'], ['linux', 'File Manager'], [undefined, 'File Manager']])('on %s is %s', (platform, name) => {
    expect(fileManagerName(platform)).toBe(name);
  });
});

describe('commands that show files', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
    vi.resetModules();
  });

  it.each([['darwin', 'Finder'], ['win32', 'File Explorer'], ['linux', 'File Manager']])('name the file manager of the page\'s platform: %s', async (platform, name) => {
    vi.resetModules();
    window.hackdeskAPI = { platform } as NonNullable<typeof window.hackdeskAPI>;
    const { getElectronAction } = await import('./electron-actions');
    expect(getElectronAction('reveal-note-in-finder').label).toBe(`Reveal Note in ${name}`);
    expect(getElectronAction('reveal-vault-in-finder').label).toBe(`Reveal Local Vault in ${name}`);
  });
});
