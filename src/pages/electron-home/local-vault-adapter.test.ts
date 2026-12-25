import { describe, expect, it, vi } from 'vitest';

import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { localDocumentRepositoryValue, readVaultDocument } from './local-vault-adapter';

const listing = (...paths: string[]): WorkspaceLists => ({
  workspace: 'vault-1',
  folders: [],
  notes: paths.map((path) => ({
    id: 'note', title: 'File name', path, folder: null, createdAtMillis: 1, updatedAtMillis: 2, revision: 'listed',
  })),
  skippedFiles: [],
});

describe('a note of the Local Vault', () => {
  it('has the text it was read with, where its folder has the file now', async () => {
    const call = vi.fn(async () => ({ title: 'Plan', content: 'Text', revision: 'read' }));
    const api = { providers: { call } } as unknown as HackDeskElectronAPI;
    const document = await readVaultDocument(api, { provider: 'vault', workspace: null, id: 'note' }, listing('Old.md'));
    expect(document).toMatchObject({ title: 'Plan', content: 'Text', localRevision: 'read', localVaultId: 'vault-1', localRelativePath: 'Old.md' });
    expect(localDocumentRepositoryValue(document, listing('New.md'))?.data)
      .toMatchObject({ title: 'Plan', content: 'Text', localRevision: 'read', localRelativePath: 'New.md' });
    // Its file is gone: the window still shows where it was.
    expect(localDocumentRepositoryValue(document, listing())?.data).toMatchObject({ content: 'Text', localRelativePath: 'Old.md' });
  });
});
