import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, HackDeskElectronAPI, RepositoryValue } from '@/lib/electron-api';

import { readNote, withLastRead } from './read-note';

describe('readNote', () => {
  it('reads a note of a plugin through its provider, and gives what it says is wrong', async () => {
    const call = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ title: 'A', content: 'Text', revision: '1' }));
    const api = { providers: { call } } as unknown as HackDeskElectronAPI;
    const note = { provider: 'box', workspace: null, id: 'a' };
    expect(await readNote(api, note)).toMatchObject({ source: 'remote', data: { ...note, title: 'A', content: 'Text', etag: '1' } });
    expect(call).toHaveBeenCalledExactlyOnceWith('box', 'read', note);

    call.mockRejectedValue(new Error('Error invoking remote method \'providers:call\': Error: The box is locked.'));
    expect(await readNote(api, note)).toEqual({ source: 'error', error: 'The box is locked.' });
  });

  it('still shows the last read when the next one fails', () => {
    const last: RepositoryValue<DocumentSummary> = { source: 'remote', data: { id: 'a' } as DocumentSummary };
    const failed: RepositoryValue<DocumentSummary> = { source: 'error', error: 'Locked.' };
    expect(withLastRead(failed, last)).toEqual({ ...failed, data: last.data });
    expect(withLastRead(failed, undefined)).toBe(failed);
    expect(withLastRead(last, undefined)).toBe(last);
  });
});
