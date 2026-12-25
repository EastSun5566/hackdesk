import { expect, it, vi } from 'vitest';
import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';
import { readComparisonSource } from './read-comparison-source';

it('rejects cached HackMD content and reads a file as it is on disk', async () => {
  const getNote = vi.fn(async () => ({ source: 'cached', data: { title: 'Cached', content: 'old' } }));
  const call = vi.fn(async () => ({ title: 'Disk', content: 'new', revision: 'h' }));
  const api = { hackmd: { getNote }, providers: { call } } as unknown as HackDeskElectronAPI;
  const note = { provider: 'hackmd', workspace: null, id: 'note' } as DocumentSummary;
  const signal = new AbortController().signal;
  await expect(readComparisonSource(api, note, signal)).rejects.toThrow('latest note');
  await expect(readComparisonSource(api, { ...note, provider: 'vault' }, signal)).resolves.toEqual({ title: 'Disk', content: 'new' });
  expect(call).toHaveBeenCalledExactlyOnceWith('vault', 'read', { provider: 'vault', workspace: null, id: 'note' });
});
